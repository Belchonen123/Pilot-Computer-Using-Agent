import { useEffect, useState } from 'react';

import type { AgentEvent } from '../shared/types';
import type { PilotBridge } from './pilot-types';

/**
 * Subscribes to main-process {@link AgentEvent}s and appends each to a session timeline
 * (newest at the end of the array).
 */
export function useAgentEvents(pilot: PilotBridge): AgentEvent[] {
  const [events, setEvents] = useState<AgentEvent[]>([]);

  useEffect(() => {
    return pilot.onAgentEvent((e) => {
      setEvents((prev) => [...prev, e]);
    });
  }, [pilot]);

  return events;
}
