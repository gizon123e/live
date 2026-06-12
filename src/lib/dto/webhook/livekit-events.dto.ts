// src/livekit/dto/livekit-events.dto.ts

export class RoomDto {
  sid: string;
  name: string;
  emptyTimeout: number;
  departureTimeout: number;
  creationTime: string;
  creationTimeMs: string;
  turnPassword: string;
  enabledCodecs: any[]; // bisa ditipekan lebih spesifik jika perlu
}

export class ParticipantDto {
  sid: string;
  identity: string;
  state: string;
  joinedAt: string;
  joinedAtMs: string;
  version: number;
  permission: {
    canSubscribe: boolean;
    hidden: boolean;
    recorder: boolean;
  };
  disconnectReason?: string;
}

export class ParticipantLeftEventDto {
  event: 'participant_left';
  room: RoomDto;
  participant: ParticipantDto;
  id: string;
  createdAt: string;
}

export class ParticipantJoinEventDto {
  event: 'participant_joined';
  room: RoomDto;
  participant: ParticipantDto;
  id: string;
  createdAt: string;
}

export class RoomStartedEventDto {
  event: 'room_started';
  room: RoomDto;
  id: string;
  createdAt: string;
}

export class RoomFinishedEventDto {
  event: 'room_finished';
  room: RoomDto;
  id: string;
  createdAt: string;
}
