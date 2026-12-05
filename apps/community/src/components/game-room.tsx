'use client';

import { LiveChat } from '@galaxie/widgets';

export function GameRoom({ eventId }: { eventId: string }) {
  return <LiveChat eventId={eventId} height={560} />;
}
