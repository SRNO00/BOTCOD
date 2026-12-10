// คำนวณวัน เดือน ปี และเวลาปัจจุบันตาม "นาฬิกาในโรล" ที่สตาฟตั้งไว้
export function getRoleplayDateTime(config) {
  const eraLabel = config?.rpEraLabel || 'วันที่ 1 เดือน 1 ปีที่ 1';
  const baseTs = config?.rpBaseTimestamp ?? Date.UTC(2026, 0, 1, 8, 0, 0);
  const updatedAt = config?.rpRealUpdatedAt ?? Date.now();
  const speed = config?.rpTimeSpeed ?? 1;

  // คำนวณเวลาที่เดินไปตามความเร็วของโรล
  const elapsedRealMs = Math.max(0, Date.now() - updatedAt);
  const currentRpMs = baseTs + elapsedRealMs * speed;
  const rpDate = new Date(currentRpMs);

  // ดึงตัวเลข "วันที่ X", "เดือน Y", "ปี Z" จากข้อความ rpEraLabel ที่สตาฟตั้งไว้ (บวกจำนวนวันที่เดินข้ามเที่ยงคืน)
  const baseDayStart = Date.UTC(
    new Date(baseTs).getUTCFullYear(),
    new Date(baseTs).getUTCMonth(),
    new Date(baseTs).getUTCDate()
  );
  const extraDaysPassed = Math.max(0, Math.floor((currentRpMs - baseDayStart) / (24 * 60 * 60 * 1000)));

  const dayMatch = eraLabel.match(/วันที่\s*(\d+)/);
  const monthMatch = eraLabel.match(/เดือน(?:ที่)?\s*(\d+)/);
  const yearMatch = eraLabel.match(/ปี(?:ศักราช|ที่)?\s*(\d+)/);

  const startDay = dayMatch ? parseInt(dayMatch[1], 10) : 1;
  let month = monthMatch ? parseInt(monthMatch[1], 10) : 1;
  let year = yearMatch ? parseInt(yearMatch[1], 10) : 1;

  // คำนวณวันและเดือนที่เลื่อนไปตามเวลาในโรล (กำหนดให้ 1 เดือนในโรลมี 30 วัน)
  let totalDay = startDay + extraDaysPassed;
  while (totalDay > 30) {
    totalDay -= 30;
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }

  const day = totalDay;
  const hour = rpDate.getUTCHours();
  const minute = rpDate.getUTCMinutes();

  const pad2 = (n) => String(n).padStart(2, '0');
  const monthKey = `Y${year}-M${pad2(month)}`;
  const dateKey = `Y${year}-M${pad2(month)}-D${pad2(day)}`;
  const displayDate = `วันที่ ${day} เดือน ${month} ปีที่ ${year}`;
  const displayTime = `${pad2(hour)}:${pad2(minute)} น.`;

  return {
    year,
    month,
    day,
    hour,
    minute,
    monthKey,
    dateKey,
    displayDate,
    displayTime,
    fullText: `${displayDate} เวลา ${displayTime}`,
  };
}