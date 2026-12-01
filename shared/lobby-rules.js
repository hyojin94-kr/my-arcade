export const ROOM_TTL = 24 * 60 * 60 * 1000;
export const ROOM_CODE = /^[A-Z0-9]{6}$/;

export function cleanRoomName(value, nickname) {
  if (typeof value !== 'string') throw new Error('방 이름을 확인하세요.');
  const title = value.trim();
  if (Array.from(title).length > 30 || /[\u0000-\u001f\u007f]/u.test(title)) {
    throw new Error('방 이름은 줄바꿈 없이 30자 이하여야 합니다.');
  }
  return title || nickname + '님의 방';
}
