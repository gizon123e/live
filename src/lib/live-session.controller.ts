import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Logger,
  Param,
  Post,
  Query,
  RawBodyRequest,
  Req,
  UploadedFile,
  UseInterceptors,
  Headers,
} from '@nestjs/common';
import 'multer';
import { Request } from 'express';
import { StartLiveStreamingDto } from './dto/start-live-streaming.dto';
import { Types } from 'mongoose';
import { ConfigService } from '@nestjs/config';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiCommentLive,
  ApiGetCommentLive,
  ApiStartLive,
} from './live-session.swagger';
import { LivekitHelperService } from '@r-rauda/livekit-helper';
import { LiveSessionService } from './live-session.service';
import { GetUser, ProtectedController, Public } from '@ar-rauda/core';

@Controller('live')
@ProtectedController('live')
export class LiveSessionController {
  private readonly logger = new Logger(LiveSessionController.name);

  constructor(
    private readonly livekitService: LivekitHelperService,
    private readonly liveSessionService: LiveSessionService,
    private readonly configService: ConfigService,
  ) {}

  @Post('start')
  @UseInterceptors(FileInterceptor('thumbnail'))
  @ApiStartLive()
  async startLive(
    @UploadedFile() thumbnail: Express.Multer.File,
    @GetUser('id') userId: string,
    @Body() payload: StartLiveStreamingDto,
  ) {
    if (!thumbnail) throw new BadRequestException('Thumbnail not found');

    await this.liveSessionService.validateUserBeforeStart(userId);
    const roomId = new Types.ObjectId();
    const roomName = `${userId}-${roomId}`;
    const token = await this.livekitService.generateToken(
      userId,
      roomName,
      true,
    );
    const metadata = {
      roomId,
      ustadz: payload.ustadz,
      title: payload.title,
      creatorId: userId,
      themeId: payload.themeId,
      durasi: payload.durasi,
      thumbnail: await this.livekitService.uploadPictLive(roomName, thumbnail),
    };
    await this.liveSessionService.setMetadataLiveRoom(
      metadata,
      roomId.toString(),
    );
    return { token, roomName };
  }

  @Post('comment')
  @ApiCommentLive()
  async comment(
    @Body() payload: { roomName: string; comment: string },
    @GetUser('id') userId: string,
  ) {
    await this.liveSessionService.createComment(
      payload.roomName,
      payload.comment,
      userId,
    );
  }

  @Get('comment/:liveId')
  @ApiGetCommentLive()
  async getComment(
    @Query() query: { offset?: string; limit?: number },
    @Param('liveId') liveId: string,
  ) {
    return this.liveSessionService.getComment(query, liveId);
  }

  @Public()
  @Get('validate-room/:key')
  async validateRoom(@Param('key') key: string) {
    await this.liveSessionService.validateRoomName(key);
    return { valid: true };
  }

  @Public()
  @Post('join-session')
  async joinSession(
    @Body() body: { roomName: string; userId: string; nama_lengkap: string },
  ) {
    await this.liveSessionService.handleUserJoin(body.roomName, {
      id: body.userId,
      nama_lengkap: body.nama_lengkap,
    });
  }

  @Public()
  @Post('webhook')
  async webhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('authorization') authHeader: string,
  ) {
    const raw = req.rawBody ?? (req.body as Buffer);
    const data = await this.livekitService.getDataWebhook(raw, authHeader);

    const { event } = data;
    const prefix_event = data.room?.name?.split(':')[0] ?? 'unknown';

    if (prefix_event === 'listening') return;
    switch (event) {
      case 'room_started':
        return this.liveSessionService.handleRoomStarted(data);
      case 'room_finished':
        return this.liveSessionService.handleRoomFinished(data);
      case 'track_published':
        return this.liveSessionService.startStreaming(data);
      default:
        this.logger.warn(`Unhandled LiveKit webhook event: ${event}`);
    }
  }
}
