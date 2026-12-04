/** The rooms alive in this process, by code. */
import { Rng } from '@dustline/shared';
import { randomInt } from 'node:crypto';

/** No 0/O, 1/I/L: codes get read out loud and typed on phones. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 4;
const CODE_RE = new RegExp(`^[${ALPHABET}]{${CODE_LENGTH}}$`);

export interface RegisteredRoom {
  readonly code: string;
  readonly practice: boolean;
  humanCount(): number;
  totalCount(): number;
  phaseName(): string;
  /** CPU time per simulation tick, snapshots included: recent average and worst, in ms. */
  tickCost(): { avg: number; worst: number };
}

export class RoomRegistry {
  private readonly rooms = new Map<string, RegisteredRoom>();

  add(room: RegisteredRoom): void {
    this.rooms.set(room.code, room);
  }

  remove(code: string): void {
    this.rooms.delete(code);
  }

  get(code: string): RegisteredRoom | undefined {
    return this.rooms.get(code);
  }

  has(code: string): boolean {
    return this.rooms.has(code);
  }

  get size(): number {
    return this.rooms.size;
  }

  all(): RegisteredRoom[] {
    return [...this.rooms.values()];
  }

  /** A code no live room is using. */
  newCode(): string {
    for (let attempt = 0; attempt < 200; attempt++) {
      let code = '';
      for (let i = 0; i < CODE_LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)];
      if (!this.rooms.has(code)) return code;
    }
    throw new Error('Could not find a free room code');
  }
}

/** Normalises what someone typed or what arrived as a start parameter. Null when it cannot be a code. */
export function parseCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.trim().toUpperCase();
  return CODE_RE.test(code) ? code : null;
}

/** Seed for a match, different every time. */
export function matchSeed(): number {
  return new Rng(randomInt(0x7fffffff)).int(0x7fffffff);
}
