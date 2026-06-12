import { applyDecorators } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';

export const ApiStartLive = () =>
  applyDecorators(ApiOperation({ summary: 'Start Live' }));

export const ApiCommentLive = () =>
  applyDecorators(ApiOperation({ summary: 'Comment Live' }));

export const ApiGetCommentLive = () =>
  applyDecorators(ApiOperation({ summary: 'Get Comment Live' }));

export const ApiJoinLive = () =>
  applyDecorators(ApiOperation({ summary: 'Join Live' }));
