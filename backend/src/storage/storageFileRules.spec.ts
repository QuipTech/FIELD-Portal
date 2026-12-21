import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import {
  AVATAR_RULE,
  DOCUMENT_RULE,
  MACHINE_DOCUMENT_RULE,
  PHOTO_RULE,
  TABLET_DOCUMENT_RULE,
  validateIncomingFile,
} from './storageFileRules';

const file = (originalname: string, bytes: number[], size = bytes.length) => ({
  originalname,
  mimetype: 'application/octet-stream',
  size,
  buffer: Buffer.from(bytes),
});

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d];
const JPEG = [0xff, 0xd8, 0xff, 0xe0];
const HEIC = [0, 0, 0, 0x18, ...Buffer.from('ftypheic')];

describe('MACHINE_DOCUMENT_RULE', () => {
  it('accepts reports and scans', () => {
    expect(
      validateIncomingFile(file('service.pdf', PDF), MACHINE_DOCUMENT_RULE)
        .contentType,
    ).toBe('application/pdf');
    expect(
      validateIncomingFile(file('scan.png', PNG), MACHINE_DOCUMENT_RULE)
        .contentType,
    ).toBe('image/png');
  });

  it.each(['site.DXF', 'site.LOC', 'surface.XML', 'machine.cfg'])(
    'accepts the machine file %s, text or binary, as opaque data',
    (name) => {
      for (const bytes of [[...Buffer.from('0\nSECTION\n')], [0, 1, 0xff]]) {
        expect(
          validateIncomingFile(file(name, bytes), MACHINE_DOCUMENT_RULE),
        ).toEqual({
          extension: name.split('.')[1].toLowerCase(),
          contentType: 'application/octet-stream',
        });
      }
      expect(() =>
        validateIncomingFile(
          file(name, [0x4d, 0x5a, 0x90, 0x00]),
          MACHINE_DOCUMENT_RULE,
        ),
      ).toThrow(BadRequestException);
      expect(() =>
        validateIncomingFile(file(name, [0x30, 0x0a]), DOCUMENT_RULE),
      ).toThrow(BadRequestException);
    },
  );

  it('refuses a renamed executable and anything over 20 MB', () => {
    const executable = [0x4d, 0x5a, 0x90, 0x00];
    expect(() =>
      validateIncomingFile(
        file('report.pdf', executable),
        MACHINE_DOCUMENT_RULE,
      ),
    ).toThrow(BadRequestException);
    expect(() =>
      validateIncomingFile(
        file('big.pdf', PDF, 20 * 1024 * 1024 + 1),
        MACHINE_DOCUMENT_RULE,
      ),
    ).toThrow(PayloadTooLargeException);
  });
});

describe('TABLET_DOCUMENT_RULE', () => {
  it('accepts a file of 50 MB and refuses a larger one', () => {
    const limit = 50 * 1024 * 1024;
    expect(
      validateIncomingFile(
        file('site.dxf', [0x30, 0x0a], limit),
        TABLET_DOCUMENT_RULE,
      ).extension,
    ).toBe('dxf');
    expect(() =>
      validateIncomingFile(
        file('site.dxf', [0x30, 0x0a], limit + 1),
        TABLET_DOCUMENT_RULE,
      ),
    ).toThrow(PayloadTooLargeException);
  });
});

describe('validateIncomingFile', () => {
  it('stores the content type for the extension, not the client’s MIME type', () => {
    expect(
      validateIncomingFile(file('Manual.PDF', PDF), DOCUMENT_RULE),
    ).toEqual({
      extension: 'pdf',
      contentType: 'application/pdf',
    });
    expect(
      validateIncomingFile(file('fault.heic', HEIC), PHOTO_RULE).contentType,
    ).toBe('image/heic');
  });

  it('rejects a file whose bytes don’t match its extension', () => {
    expect(() =>
      validateIncomingFile(
        file('invoice.pdf', [0x4d, 0x5a, 0x90, 0x00]),
        DOCUMENT_RULE,
      ),
    ).toThrow(BadRequestException);
  });

  it('types a phone photo by its bytes when the name has no or the wrong extension', () => {
    expect(validateIncomingFile(file('photo', JPEG), PHOTO_RULE)).toEqual({
      extension: 'jpg',
      contentType: 'image/jpeg',
    });
    expect(
      validateIncomingFile(file('IMG_0012.HEIC', JPEG), PHOTO_RULE).contentType,
    ).toBe('image/jpeg');
    expect(() =>
      validateIncomingFile(file('photo', [0x4d, 0x5a, 0x90, 0x00]), PHOTO_RULE),
    ).toThrow(BadRequestException);
  });

  it('never sniffs a document type from an unnamed file', () => {
    expect(() =>
      validateIncomingFile(file('upload', PDF), DOCUMENT_RULE),
    ).toThrow(BadRequestException);
  });

  it('rejects types a folder doesn’t accept', () => {
    expect(() =>
      validateIncomingFile(file('photo.heic', HEIC), AVATAR_RULE),
    ).toThrow(BadRequestException);
    expect(() =>
      validateIncomingFile(file('scan.png', PNG), DOCUMENT_RULE),
    ).toThrow(BadRequestException);
  });

  it('enforces each folder’s size limit', () => {
    expect(() =>
      validateIncomingFile(
        file('me.jpg', JPEG, 5 * 1024 * 1024 + 1),
        AVATAR_RULE,
      ),
    ).toThrow(PayloadTooLargeException);
    expect(
      validateIncomingFile(file('me.jpg', JPEG, 5 * 1024 * 1024), AVATAR_RULE)
        .extension,
    ).toBe('jpg');
  });

  it('rejects a missing or empty file', () => {
    expect(() => validateIncomingFile(undefined, PHOTO_RULE)).toThrow(
      BadRequestException,
    );
    expect(() =>
      validateIncomingFile(file('empty.png', []), PHOTO_RULE),
    ).toThrow(BadRequestException);
  });
});
