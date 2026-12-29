// The topic of a message notice, in one place for the worker that sends it and for erase-person.ts that takes it back:
// one per conversation and writer, so an unread one moves up on the bell instead of repeating, and a writer's account
// being erased takes her notices with it (her id is in the topic). No server import.
export const messageTopic = (conversationId: string, writerId: string) => `message:${conversationId}:${writerId}`;
