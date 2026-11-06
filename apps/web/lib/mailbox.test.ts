import { describe, expect, it } from 'vitest';
import { mailboxKey, sameMailbox } from './mailbox';

describe('one Gmail inbox, several spellings', () => {
  it('ignores dots, +labels, case and googlemail.com for Gmail', () => {
    expect(sameMailbox('rp2230.career@gmail.com', 'rp2230career@gmail.com')).toBe(true);
    expect(sameMailbox(' RP2230.Career+bank@GoogleMail.com ', 'rp2230career@gmail.com')).toBe(true);
    expect(mailboxKey('a.b.c@gmail.com')).toBe('abc@gmail.com');
  });
  it('compares other providers as typed (only case and spaces ignored)', () => {
    expect(sameMailbox('first.last@example.com', 'firstlast@example.com')).toBe(false);
    expect(sameMailbox('First.Last@Example.com ', 'first.last@example.com')).toBe(true);
    expect(sameMailbox('a+b@example.com', 'a@example.com')).toBe(false);
  });
  it('leaves something that is not an address alone', () => {
    expect(mailboxKey('nobody')).toBe('nobody');
  });
});
