import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'vic:isPublic';
export const IS_INTERNAL = 'vic:isInternal';

/** Skips the user JWT guard (health, metrics, login). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Marks a route as agent-only: the service token guard applies instead of the user JWT. */
export const Internal = () => SetMetadata(IS_INTERNAL, true);
