/**
 * Decorative title backdrop, drawn on resize at low resolution. No game objects or map data here:
 * the traveller in front is the selected workbook's actual animated player.
 */
export function paintEntrance(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  if (!canvas.clientHeight) return;
  // Compose the gates around the title even on phones; cropping the desktop image leaves only sky.
  canvas.width = Math.max(110, Math.min(512, Math.round(canvas.height * canvas.clientWidth / canvas.clientHeight)));
  const { width, height } = canvas;
  const narrow = width < 280;
  const rect = (x: number, y: number, w: number, h: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  };
  const glow = (x: number, y: number, size: number, tint: string) => {
    const light = ctx.createRadialGradient(x, y, 0, x, y, size);
    light.addColorStop(0, tint);
    light.addColorStop(1, tint.slice(0, 7) + "00");
    ctx.fillStyle = light;
    ctx.fillRect(x - size, y - size, size * 2, size * 2);
  };
  const sky = ctx.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, "#080f23");
  sky.addColorStop(0.41, "#234663");
  sky.addColorStop(0.67, "#7fb5ba");
  sky.addColorStop(1, "#18283d");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);
  for (let i = 1; i < width / 3; i++) {
    const x = Math.floor(width * ((i * 151) % 511) / 511);
    const y = (i * 17 + i * i) % 134;
    rect(x, y, 1, 1, i % 3 === 0 ? "#a5bdce" : "#617d9e");
    if (i % 17 === 0) {
      rect(x, y - 1, 1, 3, "#adcde9");
      rect(x - 1, y, 3, 1, "#adcde9");
    }
  }
  const moonX = width * (narrow ? 0.37 : 0.31);
  const moonY = narrow ? 48 : 75;
  const radius = narrow ? 10 : 16;
  glow(moonX, moonY, radius * 5, "#8ed4ed88");
  for (let i = -radius; i <= radius; i++) {
    const dx = Math.floor(Math.sqrt(radius * radius - i * i));
    rect(moonX - dx, moonY + i, 2 * dx + 1, 1, i > radius * 0.55 ? "#a2d1e3" : "#e1f4e9");
  }
  for (let i = 0; i < 28; i++) {
    const x = (i * 79) % 480;
    const y = 47 + (i * 47) % 95;
    rect(x, y, 17 + (i % 7) * 5, 1, "#c3ecff20");
    rect(x + 8, y - 2, 10 + (i % 4) * 4, 2, "#c3ecff15");
  }
  // Layered rock shelves and a distant keep with little pinpricks of light.
  for (const [layer, color] of ["#315670", "#1f3a53", "#14263e"].entries()) {
    for (let x = 0; x < width; x += 2) {
      const ridge = 135 + layer * 20 + 8 * Math.sin(x / 13 + layer * 2) + 17 * Math.cos(x / 43 + layer) +
        4 * Math.sin(x / 5) + 2 * Math.cos(x);
      rect(x, ridge, 2, height, color);
    }
  }
  for (const [column, y, w] of [[104, 134, 18], [132, 146, 10], [342, 135, 13], [362, 115, 24], [390, 129, 14], [427, 142, 15]]) {
    const x = Math.round(width * column / 512);
    rect(x, y, w, 68, "#17293e");
    rect(x - 2, y, w + 4, 3, "#112039");
    for (let i = 0; i < w / 2; i++) rect(x + i, y - 2 - i * 2, w - 2 * i, 2, "#17293e");
    for (let i = 0; i < 4; i++) {
      rect(x + 3, y + 8 + i * 10, 1, 3, i % 3 ? "#ffbf80" : "#749bb0");
      rect(x + w - 5, y + 8 + i * 10, 1, 3, i % 2 ? "#749bb0" : "#fad297");
    }
  }
  rect(0, 185, width, height, "#0c1628");
  for (let i = 0; i < 15; i++) {
    const y = 190 + i * i * 0.55;
    const half = 61 + i * 8;
    rect(width / 2 - half, y, half * 2, 1 + i / 5, "#24374a");
    rect(width / 2 - half, y + 2, half * 2, 1, "#08101e");
  }
  // Facing stone gates, staggered masonry, ribbed columns and firelight on their inner edges.
  for (const side of [0, 1]) {
    ctx.save();
    if (side) {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }
    ctx.translate(Math.min(0, Math.round(width * (narrow ? 0.1 : 0.2)) - 109), 0);
    for (let row = 0; row < 20; row++) {
      const edge = 87 + 2 * Math.floor(2 * Math.sin(row * 1.23));
      for (let x = -(row % 2) * 14; x < edge; x += 28) {
        const end = Math.min(edge - x, 27);
        rect(x, row * 15, end + 1, 15, "#080f1b");
        rect(x, row * 15 + 1, end, 13, (row + x) % 3 ? "#101d30" : "#132338");
        rect(x, row * 15 + 1, end, 1, "#25364b");
      }
      if (row % 3 === side) rect(edge - 12, row * 15 + 3, 5, 2, "#233952");
    }
    for (let i = 0; i < 9; i++) rect(82 + i * 9, 0, 10, 103 - Math.sqrt(i * 8) * 11, "#111c31");
    rect(87, 0, 35, 220, "#091425");
    rect(90, 0, 29, 220, "#293e57");
    for (let y = 0; y < 220; y += 18) {
      rect(90, y, 26, 17, "#17283e");
      rect(91, y, 7, 17, "#0e182b");
      rect(111, y, 3, 17, "#1e344e");
      rect(118, y, 2, 17, "#54738a");
    }
    for (const y of [44, 54, 191, 199, 213]) {
      rect(81, y, 45, 9, "#081326");
      rect(81, y, 45, 5, "#213750");
      rect(81, y, 45, 1, "#4e6980");
    }
    rect(45, 0, 24, 112, "#552334");
    rect(47, 0, 1, 108, "#bc7844");
    rect(66, 0, 1, 108, "#bc7844");
    for (let i = 0; i < 12; i++) rect(45 + i, 112 + i, 24 - 2 * i, 1, "#552334");
    for (let i = -10; i <= 10; i++) {
      const span = 6 - Math.round(0.6 * Math.abs(i));
      rect(57 - span, 72 + i, 1, 1, "#dea85e");
      rect(57 + span, 72 + i, 1, 1, "#dea85e");
    }
    rect(56, 69, 2, 7, "#ffcd75");
    glow(109, 142, 58, "#ff74274f");
    glow(109, 142, 20, "#ff8127ab");
    rect(106, 146, 5, 14, "#0e1723");
    rect(101, 147, 15, 3, "#221d25");
    rect(101, 146, 15, 1, "#ffd284");
    rect(104, 137, 9, 9, "#ff793d");
    rect(106, 132, 3, 12, "#ffac43");
    rect(110, 134, 2, 8, "#ffe786");
    rect(107, 139, 4, 7, "#fffbcd");
    for (let i = 0; i < 10; i++) rect(100 + (i * 7) % 17, 100 + (i * 11) % 31, 1, 2, "#fba157");
    for (let i = 0; i < 23; i++) {
      const x = (i * 13) % (narrow ? 112 : 177);
      const y = 207 + x * 0.23 + 8 * Math.cos(i);
      rect(x, y, 22, 82, "#080f1a");
      rect(x, y, 22, 2, "#293b52");
    }
    ctx.restore();
  }
}
