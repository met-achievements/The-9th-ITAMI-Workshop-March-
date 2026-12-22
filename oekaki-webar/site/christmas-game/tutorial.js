"use strict";

function drawWelcomeArt(ctx) {
  const sky = ctx.createLinearGradient(0, 0, 0, 430);
  sky.addColorStop(0, "#c7eee0");
  sky.addColorStop(1, "#eaf8ec");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 880, 430);

  circle(ctx, 435, 182, 142, "#fff5d4");
  ctx.fillStyle = "#f9fcf0";
  ctx.beginPath();
  ctx.moveTo(0, 355);
  ctx.quadraticCurveTo(180, 295, 366, 350);
  ctx.quadraticCurveTo(620, 398, 880, 316);
  ctx.lineTo(880, 430);
  ctx.lineTo(0, 430);
  ctx.closePath();
  ctx.fill();

  for (const [x, y, size] of [[92, 127, 6], [142, 60, 9], [257, 97, 5], [313, 41, 5], [522, 55, 7], [626, 125, 5], [720, 53, 7], [788, 144, 9], [835, 78, 4], [58, 253, 7], [821, 299, 5]]) {
    circle(ctx, x, y, size, "#f9fff3");
  }

  ctx.fillStyle = "#89bca64b";
  ctx.beginPath();
  ctx.ellipse(435, 375, 296, 24, 0, 0, Math.PI * 2);
  ctx.fill();

  if (document.documentElement.hasAttribute("data-personal") && pieces[1].artwork) {
    paintPiece(ctx, 6, 645, 267, 101, { angle: 0.04 });
    paintPiece(ctx, 3, 227, 310, 60, { angle: -0.12 });
    paintPiece(ctx, 1, 435, 204, 158);
  } else {
    paintPiece(ctx, 2, 235, 300, 77, { angle: -0.12 });
    paintPiece(ctx, 6, 452, 210, 153, { angle: 0.035 });
    paintPiece(ctx, 3, 611, 307, 65, { angle: 0.1 });
    paintPiece(ctx, 1, 702, 340, 36, { angle: -0.2 });
  }
  paintPiece(ctx, 0, 690, 158, 43, { angle: 0.22 });
  star(ctx, 186, 181, 12, "#ed9b53");
  star(ctx, 752, 227, 10, "#e5a25e");
}

function drawTutorial() {
  const canvas = document.getElementById("welcome-art");
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  drawWelcomeArt(ctx);
}
drawTutorial();
