/** Every Redis key the API uses, in one place. */
export const keys = {
  sessionState: (sessionId: string) => `vic:session:${sessionId}:state`,
  sessionAsked: (sessionId: string) => `vic:session:${sessionId}:asked`,
  sessionContext: (sessionId: string) => `vic:session:${sessionId}:context`,
  retrievalStash: (sessionId: string, turnIndex: number) => `vic:session:${sessionId}:retrievals:${turnIndex}`,
  embedding: (model: string, hash: string) => `vic:emb:${model}:${hash}`,
  questionBankVersion: () => 'vic:qb:version',
  eventsChannel: (sessionId: string) => `vic:events:${sessionId}`,
  eventsPattern: () => 'vic:events:*',
  throttle: (key: string) => `vic:throttle:${key}`,
};

export const SESSION_TTL_SEC = 24 * 60 * 60;
