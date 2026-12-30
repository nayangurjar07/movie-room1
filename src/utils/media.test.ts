import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractGoogleDriveFileId,
  buildDriveStreamUrl,
  buildDrivePreviewUrl,
  isValidDirectVideoUrl,
  deriveTitleFromUrl,
  normalizeRoomCode,
  formatRoomCode,
} from './media';

test('extractGoogleDriveFileId parses standard share/view/preview URLs', () => {
  const id = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345';
  assert.equal(
    extractGoogleDriveFileId(`https://drive.google.com/file/d/${id}/view?usp=sharing`),
    id,
  );
  assert.equal(
    extractGoogleDriveFileId(`https://drive.google.com/file/d/${id}/preview`),
    id,
  );
  assert.equal(
    extractGoogleDriveFileId(`https://drive.google.com/open?id=${id}`),
    id,
  );
  assert.equal(
    extractGoogleDriveFileId(`https://drive.google.com/uc?export=download&id=${id}`),
    id,
  );
  assert.equal(
    extractGoogleDriveFileId(`https://drive.usercontent.google.com/download?id=${id}&confirm=t`),
    id,
  );
});

test('extractGoogleDriveFileId accepts bare Drive file ID and rejects invalid inputs', () => {
  const id = '1aBcDeFgHiJkLmNoPqRsTuVwXyZ_12345';
  assert.equal(extractGoogleDriveFileId(id), id);
  assert.equal(extractGoogleDriveFileId(''), null);
  assert.equal(extractGoogleDriveFileId('https://example.com/file/d/123456789012345/view'), null);
  assert.equal(extractGoogleDriveFileId('javascript:alert(1)'), null);
  assert.equal(extractGoogleDriveFileId('too-short'), null);
});

test('Drive URL builders encode file IDs safely', () => {
  assert.equal(buildDriveStreamUrl('abc123456789'), '/api/drive-stream/abc123456789');
  assert.equal(
    buildDrivePreviewUrl('abc123456789'),
    'https://drive.google.com/file/d/abc123456789/preview',
  );
});

test('direct video URL validation and title derivation', () => {
  assert.equal(isValidDirectVideoUrl('https://cdn.example.com/movies/dune.mp4'), true);
  assert.equal(isValidDirectVideoUrl('http://localhost:8080/clip.webm'), true);
  assert.equal(isValidDirectVideoUrl('ftp://example.com/movie.mp4'), false);
  assert.equal(isValidDirectVideoUrl('not a url'), false);
  assert.equal(
    deriveTitleFromUrl('https://cdn.example.com/movies/Blade_Runner-2049.mp4'),
    'Blade Runner 2049',
  );
});

test('room code normalization and formatting', () => {
  assert.equal(normalizeRoomCode(' ab-c 123 '), 'ABC123');
  assert.equal(formatRoomCode('ABC123'), 'ABC-123');
  assert.equal(formatRoomCode('TEST'), 'TEST');
});
