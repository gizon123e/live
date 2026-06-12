import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { LiveSessionController } from './live-session.controller';
import { MongooseModule } from '@nestjs/mongoose';
import { LiveSessionService } from './live-session.service';
import * as express from 'express';

import { SharedInfraModule, LtRoomModule } from '@ar-rauda/shared-infra';
import {
  Channel,
  ChannelSchema,
  CommentLive,
  CommentLiveSchema,
  Lecture,
  LectureSchema,
  LiveSession,
  LiveSessionSchema,
} from '@ar-rauda/shared-schema';
import { LivekitHelperModule } from '@r-rauda/livekit-helper';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: LiveSession.name, schema: LiveSessionSchema },
      { name: Lecture.name, schema: LectureSchema },
      { name: CommentLive.name, schema: CommentLiveSchema },
      { name: Channel.name, schema: ChannelSchema },
    ]),
    LivekitHelperModule,
    SharedInfraModule,
    // Lets the room_finished webhook flip a Kajian Bareng LtRoom to COMPLETED.
    LtRoomModule,
  ],
  controllers: [LiveSessionController],
  providers: [LiveSessionService],
  exports: [LiveSessionService],
})
export class LiveSessionModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(
        express.json({
          type: 'application/webhook+json',
          limit: '10mb',
        }),
      )
      .forRoutes('live/webhook');
  }
}
