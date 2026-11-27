import { describe, expect, it } from 'vitest';
import { mailboxKey, sameMailbox } from './mailbox';

describe('one Gmail inbox, several spellings', () => {
  it('ignores dots, +labels, case and googlemail.com for Gmail', () => {
    expect(sameMailbox('some.one@gmail.com', 'someone@gmail.com')).toBe(true);
    expect(sameMailbox(' Some.One+bank@GoogleMail.com ', 'someone@gmail.com')).toBe(true);
    expect(mailboxKey('so.me.one@gmail.com')).toBe('someone@gmail.com');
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
