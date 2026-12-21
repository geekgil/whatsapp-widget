import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildWhatsAppUrl,
  decodeReply,
  encodeReply,
  isValidChatId,
  isValidE164Phone,
  isValidReplyId,
} from '../src/codec.mjs';

describe('codec', () => {
  it('encodes and decodes valid standard replies', () => {
    assert.equal(encodeReply(12, 1), 1201);
    assert.deepEqual(decodeReply(1201), { chatId: 12, replyId: 1 });

    assert.equal(encodeReply(1, 1), 101);
    assert.deepEqual(decodeReply(101), { chatId: 1, replyId: 1 });

    assert.equal(encodeReply(9_999_999, 99), 999_999_999);
    assert.deepEqual(decodeReply(999_999_999), { chatId: 9_999_999, replyId: 99 });
  });

  it('encodes and decodes AI reserved replyIds (90..93)', () => {
    assert.equal(encodeReply(12, 90), 1290);
    assert.deepEqual(decodeReply(1290), { chatId: 12, replyId: 90 });
    assert.deepEqual(decodeReply(1293), { chatId: 12, replyId: 93 });
  });

  it('rejects out-of-range and non-integer inputs in encodeReply', () => {
    const invalidCases = [
      [0, 1],
      [-1, 1],
      [10_000_000, 1],
      [1.5, 1],
      [Number.NaN, 1],
      ['1', 1],
      [1, 0],
      [1, 100],
      [1, -5],
      [1, 2.5],
      [1, Number.POSITIVE_INFINITY],
      [1, '1'],
    ];

    for (const [chatId, replyId] of invalidCases) {
      assert.throws(() => encodeReply(chatId, replyId), RangeError);
    }
  });

  it('rejects out-of-range, zero-reply, and non-integer inputs in decodeReply', () => {
    const invalidValues = [
      100,
      200,
      1200,
      0,
      -5,
      1.5,
      100.5,
      1_000_000_000,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '1201',
      null,
      undefined,
    ];

    for (const value of invalidValues) {
      assert.equal(decodeReply(value), null);
    }
  });

  it('validates chatId and replyId boundaries', () => {
    assert.equal(isValidChatId(1), true);
    assert.equal(isValidChatId(9_999_999), true);
    assert.equal(isValidChatId(0), false);
    assert.equal(isValidChatId(10_000_000), false);
    assert.equal(isValidChatId(1.2), false);

    assert.equal(isValidReplyId(1), true);
    assert.equal(isValidReplyId(99), true);
    assert.equal(isValidReplyId(0), false);
    assert.equal(isValidReplyId(100), false);
    assert.equal(isValidReplyId(1.5), false);
  });

  it('validates E.164 phone numbers and builds safe WhatsApp URLs', () => {
    assert.equal(isValidE164Phone('5511999998888'), true);
    assert.equal(isValidE164Phone('12345678'), true);
    assert.equal(isValidE164Phone('123456789012345'), true);

    assert.equal(isValidE164Phone('05511999998888'), false);
    assert.equal(isValidE164Phone('+5511999998888'), false);
    assert.equal(isValidE164Phone('1234567'), false);
    assert.equal(isValidE164Phone('1234567890123456'), false);
    assert.equal(isValidE164Phone('5511999998888@s.whatsapp.net'), false);
    assert.equal(isValidE164Phone(''), false);
    assert.equal(isValidE164Phone(null), false);
    assert.equal(isValidE164Phone(5511999998888), false);

    assert.equal(
      buildWhatsAppUrl('5511999998888'),
      'https://web.whatsapp.com/send?phone=5511999998888',
    );
    assert.equal(buildWhatsAppUrl(null), 'https://web.whatsapp.com/');
    assert.equal(buildWhatsAppUrl(''), 'https://web.whatsapp.com/');
    assert.equal(buildWhatsAppUrl('5511999998888&text=evil'), 'https://web.whatsapp.com/');
    assert.equal(buildWhatsAppUrl('javascript:alert(1)'), 'https://web.whatsapp.com/');
  });
});
