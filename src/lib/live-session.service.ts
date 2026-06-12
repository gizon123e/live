import { HttpException, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, Model, Types } from 'mongoose';
import {
  ParticipantJoinEventDto,
  RoomFinishedEventDto,
  RoomStartedEventDto,
} from './dto/webhook/livekit-events.dto';
import axios from 'axios';
import { RedisService } from '@ar-rauda/shared-infra';
import {
  Channel,
  CommentLive,
  Lecture,
  LiveSession,
  User,
} from '@ar-rauda/shared-schema';
import { ConfigService } from '@nestjs/config';
import { LivekitHelperService } from '@r-rauda/livekit-helper';
import { ProjectionMap } from '@ar-rauda/shared-types';
import { LtRoomService } from '@ar-rauda/shared-infra';

interface Duration {
  milliseconds: number;
  minutes: number;
  hours: number;
  formatted: string;
  remainingMinutes: number;
  sisaWaktu: number;
}

@Injectable()
export class LiveSessionService {
  private readonly logger = new Logger(LiveSessionService.name);

  constructor(
    @InjectModel(LiveSession.name)
    private readonly liveSessionModel: Model<LiveSession>,
    @InjectModel(CommentLive.name)
    private readonly commentLiveModel: Model<CommentLive>,
    @InjectModel(Channel.name)
    private readonly channelModel: Model<Channel>,

    @InjectModel(Lecture.name)
    private readonly lectureModel: Model<Lecture>,

    private readonly redisService: RedisService,
    private readonly livekitService: LivekitHelperService,
    private readonly configService: ConfigService,
    private readonly ltRoomService: LtRoomService,
  ) {}

  listLiveFromChannel<T>(
    channelCreatorId: string,
    amount: number,
    map: ProjectionMap<T>,
  ) {
    return this.liveSessionModel.aggregate([
      {
        $match: {
          creatorId: new Types.ObjectId(channelCreatorId),
        },
      },
      {
        $sample: {
          size: amount,
        },
      },
      {
        $project: map,
      },
    ]);
  }

  async create(data: LiveSession) {
    return this.liveSessionModel.create(data);
  }

  private get redis() {
    return this.redisService.getClient();
  }

  async handleRoomStarted(body: RoomStartedEventDto) {
    const { thumbnail, roomId, creatorId, title, ustadz, themeId, durasi } =
      JSON.parse(
        (await this.redis.get(
          `live-streaming:${body.room.name.split('-')[1]}`,
        )!) as string,
      );
    await this.create({
      _id: new Types.ObjectId(roomId),
      livekitRoomSid: body.room.sid,
      creatorId: new Types.ObjectId(creatorId),
      roomName: body.room.name,
      title,
      thumbnail,
      ustadz,
      isLive: false,
      participantIdentities: [],
      viewerCount: 0,
      themeId: new Types.ObjectId(themeId),
      durasi,
    });
    await this.redis.del(`live-streaming:${body.room.name.split('-')[1]}`);
  }

  async startStreaming(body: ParticipantJoinEventDto) {
    this.logger.log(`Host connected to ${body.room.name}; starting RTMP egress`);
    const sanitizedRoomname = body.room.name.replace(/\s+/g, '_');
    const ls = await this.livekitService.startRtmpEgress(
      body.room.name,
      `${this.configService.get('RTMP_URL')}/${sanitizedRoomname}`,
      'grid',
    );
    await this.liveSessionModel.findOneAndUpdate(
      { roomName: body.room.name },
      { isLive: true, startedAt: new Date(), egressId: ls.egressId },
    );
  }

  async handleRoomFinished(body: RoomFinishedEventDto) {
    // Kajian Bareng rooms mint their LiveKit token with the LtRoom slug as the
    // room name, so when the host ends the session the webhook's room.name maps
    // straight back to an LtRoom. If it matches, transition it to COMPLETED and
    // stop — the LiveSession/Lecture flow below is a different feature.
    // NOTE: replay URL is left null here; populating it requires starting an
    // audio egress at go-live (follow-up), keyed by the same slug.
    const ltRoom = await this.ltRoomService.completeRoomBySlug(body.room.name);
    if (ltRoom) return;

    const live = await this.liveSessionModel.findOneAndUpdate(
      { livekitRoomSid: body.room.sid },
      { isLive: false, endedAt: new Date() },
      {
        new: true,
      },
    );

    if (!live) return;
    const channel = await this.channelModel.findOne({
      ownerId: live.creatorId,
    });

    const audioUrl = `${this.configService.get('S3_URL')}/live-kajian/${live.roomName}/index.m3u8`;
    const imageUrl = live.thumbnail;

    const [audioMetadata, imageMetadata] = await Promise.all([
      this.getM3u8Metadata(audioUrl),
      this.getImageMetadata(imageUrl!),
    ]);

    await Promise.all([
      this.lectureModel.create({
        title: live.title,
        roomName: live.roomName,
        channelId: channel!._id,
        ustadz: live.ustadz,
        audioUrl,
        imageUrl,
        duration: audioMetadata.duration,
        isLive: true,
        audioMetadata,
        imageMetadata,
        themeId: live.themeId,
      }),
      this.liveSessionModel.findOneAndDelete({
        roomName: live.roomName,
      }),
      axios.post(
        `${this.configService.get('LIVE_WORKER_URL')}/api/live/finish`,
        {
          room_name: live.roomName,
        },
      ),
    ]);
  }

  async setMetadataLiveRoom(
    data: { ustadz: string; title: string; thumbnail: string },
    roomSid: string,
  ) {
    await this.redis.set(`live-streaming:${roomSid}`, JSON.stringify(data));
  }

  async findAllActive() {
    const data = await this.liveSessionModel
      .find({ isLive: true })
      .select('creatorId roomName title createdAt thumbnail ustadz')
      .lean();

    return data.map((data) => ({
      ...data,
      link: `${this.configService.get('HOST')}/api/live/join/${data.roomName}`,
    }));
  }

  async findActiveById(id: string) {
    const data = await this.liveSessionModel
      .findOne({ _id: new Types.ObjectId(id), isLive: true })
      .select('creatorId roomName title createdAt thumbnail ustadz')
      .lean();

    if (!data) throw new HttpException('Sesi live sudah berakhir!', 410);

    return {
      ...data,
      link: `${this.configService.get('HOST')}/api/live/join/${data.roomName}`,
    };
  }

  async validateRoomName(roomName: string) {
    const data = await this.liveSessionModel
      .findOne({ roomName, isLive: true })
      .lean();
    if (!data) throw new HttpException('Kajian Live tidak ditemukan', 400);
    return data;
  }

  async endLive(creatorId: string) {
    return this.liveSessionModel.findOneAndUpdate(
      { creatorId, isLive: true },
      { isLive: false, endedAt: new Date() },
    );
  }

  async createComment(roomName: string, comment: string, userId: string) {
    const live = await this.validateRoomName(roomName);

    return this.commentLiveModel.create({
      liveId: live._id,
      userId: new Types.ObjectId(userId),
      comment,
    });
  }

  getComment(query: { offset?: string; limit?: number }, liveId: string) {
    const filter: FilterQuery<CommentLive> = {
      liveId: new Types.ObjectId(liveId),
    };

    if (query.offset) {
      filter['createdAt'] = { $lt: new Date(query.offset) };
    }

    const limit = query.limit ? query.limit : 10;

    return this.commentLiveModel
      .find(filter)
      .populate<{ userId: User }>({
        path: 'userId',
        select: 'nama_lengkap',
      })
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean()
      .then((data) => ({
        message: 'Berhasil mendapatkan data',
        data: data.map((data) => {
          const { userId, ...rest } = data;
          return {
            ...rest,
            userId: userId._id,
            nama_lengkap: userId.nama_lengkap,
          };
        }),
      }));
  }

  async validateUserBeforeStart(creatorId: string) {
    const data = await this.liveSessionModel
      .findOne({ creatorId: new Types.ObjectId(creatorId), isLive: true })
      .lean();
    if (data) throw new HttpException('Kamu sedang berada di sesi live', 400);
  }

  async handleUserJoin(
    roomName: string,
    user: { id: string; nama_lengkap: string },
  ) {
    let session = await this.liveSessionModel
      .findOne({ roomName, isLive: true })
      .populate({ path: 'participantIdentities', select: 'nama_lengkap' })
      .lean();

    if (!session) return;

    const alreadyExists = session.participantIdentities
      .map((p) => p._id.toString())
      .includes(user.id.toString());

    if (!alreadyExists) {
      session = await this.liveSessionModel.findOneAndUpdate(
        { roomName },
        {
          $inc: { viewerCount: 1, 'metadata.total_viewer': 1 },
          $push: {
            participantIdentities: new Types.ObjectId(user.id),
            'metadata.participants': new Types.ObjectId(user.id),
          },
        },
        { new: true },
      );
    }

    await this.redisService.getClient().publish(
      `live.stats`,
      JSON.stringify({
        stats: {
          total_listener: session!.viewerCount,
          sisa_live: this.calculateDuration(
            session!.startedAt!.getTime(),
            session!.durasi,
          ),
        },
        roomName,
      }),
    );
  }

  private calculateDuration(
    startedAt: number,
    maxDurationHours: number,
  ): Duration {
    const startTime = new Date(startedAt);
    const currentTime = new Date();
    const durationMs = currentTime.getTime() - startTime.getTime();

    const minutes = Math.floor(durationMs / (1000 * 60));
    const hours = Math.floor(minutes / 60);
    const remainingMinutes = minutes % 60;
    const maxDurationMinutes = maxDurationHours * 60;

    const formatted =
      hours > 0 ? `${hours}h ${remainingMinutes}m` : `${minutes}m`;

    return {
      milliseconds: durationMs,
      minutes,
      hours,
      formatted,
      remainingMinutes,
      sisaWaktu: maxDurationMinutes - minutes,
    };
  }

  private async getM3u8Metadata(m3u8Url: string): Promise<{
    duration: number;
    size: number;
    type: string;
    originalName: string;
  }> {
    const { data: manifest } = await axios.get<string>(m3u8Url);
    const baseUrl = m3u8Url.substring(0, m3u8Url.lastIndexOf('/') + 1);

    const extinf: string[] = manifest.match(/#EXTINF:([\d.]+)/g) ?? [];

    const duration = extinf.reduce((sum, line) => {
      return sum + parseFloat(line.replace('#EXTINF:', ''));
    }, 0);

    const segments = manifest
      .split('\n')
      .filter((line) => line.endsWith('.ts') || line.endsWith('.aac'))
      .map((seg) => (seg.startsWith('http') ? seg : `${baseUrl}${seg}`));

    const sizes = await Promise.all(
      segments.map(async (seg) => {
        try {
          const { headers } = await axios.head(seg);
          const contentLength = headers['content-length'];
          const normalizedLength = Array.isArray(contentLength)
            ? contentLength[0]
            : String(contentLength ?? '0');
          return parseInt(normalizedLength, 10);
        } catch {
          return 0;
        }
      }),
    );
    const size = sizes.reduce((a, b) => a + b, 0);

    return {
      duration: Math.floor(duration),
      size,
      type: 'application/x-mpegURL',
      originalName: m3u8Url.split('/').pop() || 'index.m3u8',
    };
  }

  private async getImageMetadata(
    imageUrl: string,
  ): Promise<{ size: number; type: string; originalName: string }> {
    const { headers } = await axios.head(imageUrl);
    const contentLength = headers['content-length'];
    const normalizedLength = Array.isArray(contentLength)
      ? contentLength[0]
      : String(contentLength ?? '0');
    const contentType = headers['content-type'];
    const normalizedType = Array.isArray(contentType)
      ? contentType[0]
      : String(contentType ?? '');

    return {
      size: parseInt(normalizedLength, 10),
      type: normalizedType.split(';')[0] || 'image/jpeg',
      originalName: imageUrl.split('/').pop()?.split('?')[0] || 'thumbnail.jpg',
    };
  }
}
