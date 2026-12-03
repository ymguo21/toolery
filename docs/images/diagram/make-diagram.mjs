#!/usr/bin/env node
/**
 * Draws the README diagram and the repository's social preview.
 *
 * Writes how-it-works-light.svg, how-it-works-dark.svg and social-preview.png
 * into docs/images. Every string is converted to <path> outlines from the
 * Inter fonts in fonts/ (see README.md), so the SVGs need no font to display.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as fontkit from 'fontkit';
import { Resvg } from '@resvg/resvg-js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FONTS_DIR = path.join(__dirname, 'fonts');

const fonts = {
  regular: fontkit.openSync(path.join(FONTS_DIR, 'Inter-Regular.ttf')),
  medium: fontkit.openSync(path.join(FONTS_DIR, 'Inter-Medium.ttf')),
  semibold: fontkit.openSync(path.join(FONTS_DIR, 'Inter-SemiBold.ttf')),
  bold: fontkit.openSync(path.join(FONTS_DIR, 'Inter-Bold.ttf')),
  displayBold: fontkit.openSync(path.join(FONTS_DIR, 'InterDisplay-Bold.ttf')),
};

const r1 = (n) => Math.round(n * 10) / 10;
const r2 = (n) => Math.round(n * 100) / 100;

/**
 * Convert a text string to a single SVG <path> element with OpenType kerning.
 */
function textPath(font, text, x, y, fontSize, opts = {}) {
  const {
    align = 'left',
    letterSpacing = 0,
    fill = '#0F172A',
    opacity = 1,
  } = opts;

  const run = font.layout(text);
  const scale = fontSize / font.unitsPerEm;

  let totalW = 0;
  for (let i = 0; i < run.positions.length; i++) {
    totalW += run.positions[i].xAdvance * scale;
    if (i < run.positions.length - 1) totalW += letterSpacing;
  }

  let startX = x;
  if (align === 'center') startX = x - totalW / 2;
  else if (align === 'right') startX = x - totalW;

  const parts = [];
  let cursorX = startX;

  for (let i = 0; i < run.glyphs.length; i++) {
    const g = run.glyphs[i];
    const pos = run.positions[i];
    const gx = cursorX + pos.xOffset * scale;
    const gy = y - pos.yOffset * scale;

    for (const cmd of g.path.commands) {
      const a = cmd.args;
      switch (cmd.command) {
        case 'moveTo':
          parts.push(`M${r2(gx + a[0] * scale)} ${r2(gy - a[1] * scale)}`);
          break;
        case 'lineTo':
          parts.push(`L${r2(gx + a[0] * scale)} ${r2(gy - a[1] * scale)}`);
          break;
        case 'quadraticCurveTo':
          parts.push(
            `Q${r2(gx + a[0] * scale)} ${r2(gy - a[1] * scale)} ${r2(gx + a[2] * scale)} ${r2(gy - a[3] * scale)}`
          );
          break;
        case 'bezierCurveTo':
          parts.push(
            `C${r2(gx + a[0] * scale)} ${r2(gy - a[1] * scale)} ${r2(gx + a[2] * scale)} ${r2(gy - a[3] * scale)} ${r2(gx + a[4] * scale)} ${r2(gy - a[5] * scale)}`
          );
          break;
        case 'closePath':
          parts.push('Z');
          break;
      }
    }
    cursorX += pos.xAdvance * scale + letterSpacing;
  }

  const opAttr = opacity < 1 ? ` fill-opacity="${opacity}"` : '';
  return {
    svg: `<path d="${parts.join('')}" fill="${fill}"${opAttr}/>`,
    width: totalW,
  };
}

function measureText(font, text, fontSize, letterSpacing = 0) {
  const run = font.layout(text);
  const scale = fontSize / font.unitsPerEm;
  let totalW = 0;
  for (let i = 0; i < run.positions.length; i++) {
    totalW += run.positions[i].xAdvance * scale;
    if (i < run.positions.length - 1) totalW += letterSpacing;
  }
  return totalW;
}

/**
 * macOS-style continuous-corner rounded rectangle path.
 */
function smoothRectPath(x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  const ext = Math.min(rr * 1.18, w / 2, h / 2);
  const c1 = rr * 0.52;
  const c2 = rr * 0.16;

  return [
    `M ${r1(x + ext)} ${r1(y)}`,
    `L ${r1(x + w - ext)} ${r1(y)}`,
    `C ${r1(x + w - c1)} ${r1(y)} ${r1(x + w - c2)} ${r1(y + c2)} ${r1(x + w)} ${r1(y + ext)}`,
    `L ${r1(x + w)} ${r1(y + h - ext)}`,
    `C ${r1(x + w)} ${r1(y + h - c1)} ${r1(x + w - c2)} ${r1(y + h - c2)} ${r1(x + w - ext)} ${r1(y + h)}`,
    `L ${r1(x + ext)} ${r1(y + h)}`,
    `C ${r1(x + c1)} ${r1(y + h)} ${r1(x + c2)} ${r1(y + h - c2)} ${r1(x)} ${r1(y + h - ext)}`,
    `L ${r1(x)} ${r1(y + ext)}`,
    `C ${r1(x)} ${r1(y + c1)} ${r1(x + c2)} ${r1(y + c2)} ${r1(x + ext)} ${r1(y)}`,
    'Z',
  ].join(' ');
}

/**
 * Theme tokens for Light and Dark macOS 26 Liquid Glass styling.
 */
const THEMES = {
  light: {
    bgBase0: '#E2ECFF',
    bgBase1: '#EEEBFF',
    bgBase2: '#F6F9FF',
    blob1: { color: '#9CC4FF', op: 0.50 },
    blob2: { color: '#CEB8FF', op: 0.48 },
    blob3: { color: '#B4DCFF', op: 0.40 },
    blob4: { color: '#E2C9FF', op: 0.36 },
    blob5: { color: '#FFFFFF', op: 0.62 },
    canvasRim: '#FFFFFF',
    canvasRimOp: 0.80,

    heroFillTop: '#FFFFFF',
    heroFillTopOp: 0.68,
    heroFillBot: '#FFFFFF',
    heroFillBotOp: 0.48,
    heroRimTop: '#FFFFFF',
    heroRimTopOp: 0.98,
    heroRimMid: '#FFFFFF',
    heroRimMidOp: 0.42,
    heroRimBot: '#BDCFF2',
    heroRimBotOp: 0.62,
    heroSheenOp: 0.95,
    heroShadowColor: '#2B3E6B',
    heroShadowOp: 0.12,
    heroShadowTightOp: 0.055,

    tileFillTop: '#FFFFFF',
    tileFillTopOp: 0.84,
    tileFillBot: '#F7FAFF',
    tileFillBotOp: 0.66,
    tileFollowTop: '#F7F5FF',
    tileFollowTopOp: 0.86,
    tileFollowBot: '#EEF2FF',
    tileFollowBotOp: 0.68,
    tileRimTop: '#FFFFFF',
    tileRimTopOp: 0.98,
    tileRimBot: '#C2D2F0',
    tileRimBotOp: 0.56,
    tileShadowColor: '#2B3E6B',
    tileShadowOp: 0.09,

    cardFillTop: '#FFFFFF',
    cardFillTopOp: 0.82,
    cardFillBot: '#F8FAFF',
    cardFillBotOp: 0.62,
    cardRimTop: '#FFFFFF',
    cardRimTopOp: 0.98,
    cardRimBot: '#C6D4F0',
    cardRimBotOp: 0.54,
    cardShadowColor: '#2B3E6B',
    cardShadowOp: 0.085,

    textPrimary: '#0F172A',
    textSecondary: '#475569',
    textMuted: '#64748B',

    exampleBg: '#334155',
    exampleBgOp: 0.085,
    exampleStroke: '#334155',
    exampleStrokeOp: 0.14,
    exampleText: '#475569',

    manifestBg: '#0284C7',
    manifestBgOp: 0.11,
    manifestStroke: '#0284C7',
    manifestStrokeOp: 0.25,
    manifestText: '#0369A1',

    arrowStart: '#2563EB',
    arrowEnd: '#6366F1',
    loopStart: '#2563EB',
    loopMid: '#5B4CE6',
    loopEnd: '#7C3AED',

    busStroke: '#4F6CE8',
    busEdgeOp: 0.22,
    busMidOp: 0.60,
    busStemOp: 0.85,

    glyphPrimary: '#1E3A8A',
    glyphSecondary: '#64748B',
    glyphBar: '#94A3B8',
    glyphBarOp: 0.44,
    glyphAccent: '#2563EB',
    glyphAccent2: '#7C3AED',
    glyphHighlightFill: '#3B82F6',
    glyphHighlightOp: 0.19,
    glyphPanelFill: '#FFFFFF',
    glyphPanelFillOp: 0.96,
    glyphPanelStroke: '#CBD5E1',
    glyphPanelStrokeOp: 0.78,

    plusFill: '#EFF4FF',
    plusFillOp: 0.78,
    plusStroke: '#64748B',
    plusStrokeOp: 0.48,
    plusGlyph: '#475569',
  },

  dark: {
    bgBase0: '#070C1D',
    bgBase1: '#0E1633',
    bgBase2: '#131B3B',
    blob1: { color: '#1E40AF', op: 0.42 },
    blob2: { color: '#5B21B6', op: 0.36 },
    blob3: { color: '#0E4D7A', op: 0.30 },
    blob4: { color: '#3730A3', op: 0.36 },
    blob5: { color: '#2563EB', op: 0.18 },
    canvasRim: '#93C5FD',
    canvasRimOp: 0.22,

    heroFillTop: '#243360',
    heroFillTopOp: 0.56,
    heroFillBot: '#151E3D',
    heroFillBotOp: 0.46,
    heroRimTop: '#FFFFFF',
    heroRimTopOp: 0.38,
    heroRimMid: '#93C5FD',
    heroRimMidOp: 0.15,
    heroRimBot: '#FFFFFF',
    heroRimBotOp: 0.12,
    heroSheenOp: 0.52,
    heroShadowColor: '#02040C',
    heroShadowOp: 0.52,
    heroShadowTightOp: 0.32,

    tileFillTop: '#293868',
    tileFillTopOp: 0.64,
    tileFillBot: '#192447',
    tileFillBotOp: 0.54,
    tileFollowTop: '#2F2E6A',
    tileFollowTopOp: 0.68,
    tileFollowBot: '#1D2148',
    tileFollowBotOp: 0.56,
    tileRimTop: '#FFFFFF',
    tileRimTopOp: 0.32,
    tileRimBot: '#93C5FD',
    tileRimBotOp: 0.12,
    tileShadowColor: '#02040C',
    tileShadowOp: 0.38,

    cardFillTop: '#253460',
    cardFillTopOp: 0.60,
    cardFillBot: '#172142',
    cardFillBotOp: 0.50,
    cardRimTop: '#FFFFFF',
    cardRimTopOp: 0.30,
    cardRimBot: '#93C5FD',
    cardRimBotOp: 0.11,
    cardShadowColor: '#02040C',
    cardShadowOp: 0.38,

    textPrimary: '#F8FAFC',
    textSecondary: '#C2D0E6',
    textMuted: '#94A3B8',

    exampleBg: '#FFFFFF',
    exampleBgOp: 0.11,
    exampleStroke: '#FFFFFF',
    exampleStrokeOp: 0.20,
    exampleText: '#D4DFEE',

    manifestBg: '#38BDF8',
    manifestBgOp: 0.17,
    manifestStroke: '#38BDF8',
    manifestStrokeOp: 0.38,
    manifestText: '#7DD3FC',

    arrowStart: '#60A5FA',
    arrowEnd: '#A78BFA',
    loopStart: '#60A5FA',
    loopMid: '#818CF8',
    loopEnd: '#C084FC',

    busStroke: '#80AEFF',
    busEdgeOp: 0.22,
    busMidOp: 0.62,
    busStemOp: 0.88,

    glyphPrimary: '#F1F5F9',
    glyphSecondary: '#94A3B8',
    glyphBar: '#A8B8D0',
    glyphBarOp: 0.36,
    glyphAccent: '#60A5FA',
    glyphAccent2: '#C084FC',
    glyphHighlightFill: '#60A5FA',
    glyphHighlightOp: 0.25,
    glyphPanelFill: '#22315E',
    glyphPanelFillOp: 0.94,
    glyphPanelStroke: '#93C5FD',
    glyphPanelStrokeOp: 0.34,

    plusFill: '#1E2C54',
    plusFillOp: 0.58,
    plusStroke: '#94A3B8',
    plusStrokeOp: 0.50,
    plusGlyph: '#D8E3F2',
  },
};

/**
 * Shared SVG <defs> for wallpaper, glass gradients, shadows, glows, and folder colors.
 * Uses color-interpolation-filters="sRGB" on all filters to eliminate dark-mode 8-bit banding.
 */
function buildDefs(theme, idPrefix, w, h, canvasRx) {
  const t = THEMES[theme];
  const p = idPrefix;

  return `
  <defs>
    <clipPath id="${p}canvasClip">
      ${canvasRx > 0 ? `<rect x="0" y="0" width="${w}" height="${h}" rx="${canvasRx}"/>` : `<rect x="0" y="0" width="${w}" height="${h}"/>`}
    </clipPath>

    <!-- Wallpaper mesh gradient -->
    <linearGradient id="${p}bgBase" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${t.bgBase0}"/>
      <stop offset="52%" stop-color="${t.bgBase1}"/>
      <stop offset="100%" stop-color="${t.bgBase2}"/>
    </linearGradient>
    <radialGradient id="${p}blob1" cx="14%" cy="18%" r="48%">
      <stop offset="0%" stop-color="${t.blob1.color}" stop-opacity="${t.blob1.op}"/>
      <stop offset="100%" stop-color="${t.blob1.color}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="${p}blob2" cx="86%" cy="16%" r="50%">
      <stop offset="0%" stop-color="${t.blob2.color}" stop-opacity="${t.blob2.op}"/>
      <stop offset="100%" stop-color="${t.blob2.color}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="${p}blob3" cx="20%" cy="88%" r="46%">
      <stop offset="0%" stop-color="${t.blob3.color}" stop-opacity="${t.blob3.op}"/>
      <stop offset="100%" stop-color="${t.blob3.color}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="${p}blob4" cx="82%" cy="84%" r="48%">
      <stop offset="0%" stop-color="${t.blob4.color}" stop-opacity="${t.blob4.op}"/>
      <stop offset="100%" stop-color="${t.blob4.color}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="${p}blob5" cx="50%" cy="32%" r="42%">
      <stop offset="0%" stop-color="${t.blob5.color}" stop-opacity="${t.blob5.op}"/>
      <stop offset="100%" stop-color="${t.blob5.color}" stop-opacity="0"/>
    </radialGradient>

    <!-- Liquid Glass Hero Panel -->
    <linearGradient id="${p}heroFill" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${t.heroFillTop}" stop-opacity="${t.heroFillTopOp}"/>
      <stop offset="100%" stop-color="${t.heroFillBot}" stop-opacity="${t.heroFillBotOp}"/>
    </linearGradient>
    <linearGradient id="${p}heroRim" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${t.heroRimTop}" stop-opacity="${t.heroRimTopOp}"/>
      <stop offset="45%" stop-color="${t.heroRimMid}" stop-opacity="${t.heroRimMidOp}"/>
      <stop offset="100%" stop-color="${t.heroRimBot}" stop-opacity="${t.heroRimBotOp}"/>
    </linearGradient>
    <linearGradient id="${p}topSheen" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0"/>
      <stop offset="16%" stop-color="#FFFFFF" stop-opacity="${t.heroSheenOp}"/>
      <stop offset="50%" stop-color="#FFFFFF" stop-opacity="${t.heroSheenOp}"/>
      <stop offset="84%" stop-color="#FFFFFF" stop-opacity="${t.heroSheenOp}"/>
      <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
    </linearGradient>

    <!-- Inner Stage Glass Tiles -->
    <linearGradient id="${p}tileFill" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${t.tileFillTop}" stop-opacity="${t.tileFillTopOp}"/>
      <stop offset="100%" stop-color="${t.tileFillBot}" stop-opacity="${t.tileFillBotOp}"/>
    </linearGradient>
    <linearGradient id="${p}tileFollowFill" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${t.tileFollowTop}" stop-opacity="${t.tileFollowTopOp}"/>
      <stop offset="100%" stop-color="${t.tileFollowBot}" stop-opacity="${t.tileFollowBotOp}"/>
    </linearGradient>
    <linearGradient id="${p}tileRim" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${t.tileRimTop}" stop-opacity="${t.tileRimTopOp}"/>
      <stop offset="55%" stop-color="${t.tileRimTop}" stop-opacity="${r2(t.tileRimTopOp * 0.25)}"/>
      <stop offset="100%" stop-color="${t.tileRimBot}" stop-opacity="${t.tileRimBotOp}"/>
    </linearGradient>

    <!-- Community Tool Glass Cards -->
    <linearGradient id="${p}cardFill" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${t.cardFillTop}" stop-opacity="${t.cardFillTopOp}"/>
      <stop offset="100%" stop-color="${t.cardFillBot}" stop-opacity="${t.cardFillBotOp}"/>
    </linearGradient>
    <linearGradient id="${p}cardRim" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${t.cardRimTop}" stop-opacity="${t.cardRimTopOp}"/>
      <stop offset="50%" stop-color="${t.cardRimTop}" stop-opacity="${r2(t.cardRimTopOp * 0.22)}"/>
      <stop offset="100%" stop-color="${t.cardRimBot}" stop-opacity="${t.cardRimBotOp}"/>
    </linearGradient>

    <!-- Loop & Pill Gradients (non-zero 2D bbox) -->
    <linearGradient id="${p}arrowGradBox" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${t.arrowStart}"/>
      <stop offset="100%" stop-color="${t.arrowEnd}"/>
    </linearGradient>
    <linearGradient id="${p}loopTopGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${t.loopStart}"/>
      <stop offset="50%" stop-color="${t.loopMid}"/>
      <stop offset="100%" stop-color="${t.loopEnd}"/>
    </linearGradient>
    <linearGradient id="${p}loopBotGrad" x1="100%" y1="0%" x2="0%" y2="0%">
      <stop offset="0%" stop-color="${t.loopEnd}"/>
      <stop offset="50%" stop-color="${t.loopMid}"/>
      <stop offset="100%" stop-color="${t.loopStart}"/>
    </linearGradient>

    <!-- UserSpaceOnUse gradients for horizontal/vertical bus lines -->
    <linearGradient id="${p}busHoriz" gradientUnits="userSpaceOnUse" x1="160" y1="518" x2="1440" y2="518">
      <stop offset="0%" stop-color="${t.busStroke}" stop-opacity="${t.busEdgeOp}"/>
      <stop offset="25%" stop-color="${t.busStroke}" stop-opacity="${r2(t.busMidOp * 0.72)}"/>
      <stop offset="50%" stop-color="${t.busStroke}" stop-opacity="${t.busMidOp}"/>
      <stop offset="75%" stop-color="${t.busStroke}" stop-opacity="${r2(t.busMidOp * 0.72)}"/>
      <stop offset="100%" stop-color="${t.busStroke}" stop-opacity="${t.busEdgeOp}"/>
    </linearGradient>
    <linearGradient id="${p}busVert" gradientUnits="userSpaceOnUse" x1="800" y1="520" x2="800" y2="462">
      <stop offset="0%" stop-color="${t.arrowStart}" stop-opacity="${t.busMidOp}"/>
      <stop offset="100%" stop-color="${t.arrowEnd}" stop-opacity="${t.busStemOp}"/>
    </linearGradient>

    <!-- AI Star & Jewel Emblem Gradients -->
    <linearGradient id="${p}aiStar" x1="10%" y1="0%" x2="90%" y2="100%">
      <stop offset="0%" stop-color="${theme === 'light' ? '#38BDF8' : '#7DD3FC'}"/>
      <stop offset="50%" stop-color="${theme === 'light' ? '#3B82F6' : '#60A5FA'}"/>
      <stop offset="100%" stop-color="${theme === 'light' ? '#7C3AED' : '#C084FC'}"/>
    </linearGradient>
    <radialGradient id="${p}aiAura" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${theme === 'light' ? '#60A5FA' : '#818CF8'}" stop-opacity="${theme === 'light' ? '0.32' : '0.40'}"/>
      <stop offset="65%" stop-color="${theme === 'light' ? '#818CF8' : '#A78BFA'}" stop-opacity="${theme === 'light' ? '0.08' : '0.13'}"/>
      <stop offset="100%" stop-color="#6366F1" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="${p}brandBadge" x1="8%" y1="0%" x2="92%" y2="100%">
      <stop offset="0%" stop-color="#4338CA"/>
      <stop offset="52%" stop-color="#2563EB"/>
      <stop offset="100%" stop-color="#0284C7"/>
    </linearGradient>

    <!-- Folder Color Gradients -->
    ${folderGradients(p)}

    <!-- Pure shadow-only filters (rendered behind unfiltered glass fills for zero banding) -->
    <filter id="${p}heroShadowOnly" x="-12%" y="-18%" width="124%" height="156%" color-interpolation-filters="sRGB">
      <feGaussianBlur in="SourceAlpha" stdDeviation="24" result="b1"/>
      <feOffset in="b1" dx="0" dy="18" result="o1"/>
      <feFlood flood-color="${t.heroShadowColor}" flood-opacity="${t.heroShadowOp}" result="c1"/>
      <feComposite in="c1" in2="o1" operator="in" result="s1"/>
      <feGaussianBlur in="SourceAlpha" stdDeviation="6" result="b2"/>
      <feOffset in="b2" dx="0" dy="3" result="o2"/>
      <feFlood flood-color="${t.heroShadowColor}" flood-opacity="${t.heroShadowTightOp}" result="c2"/>
      <feComposite in="c2" in2="o2" operator="in" result="s2"/>
      <feMerge>
        <feMergeNode in="s1"/>
        <feMergeNode in="s2"/>
      </feMerge>
    </filter>

    <filter id="${p}tileShadowOnly" x="-20%" y="-24%" width="140%" height="160%" color-interpolation-filters="sRGB">
      <feGaussianBlur in="SourceAlpha" stdDeviation="12" result="b"/>
      <feOffset in="b" dx="0" dy="8" result="o"/>
      <feFlood flood-color="${t.tileShadowColor}" flood-opacity="${t.tileShadowOp}" result="c"/>
      <feComposite in="c" in2="o" operator="in"/>
    </filter>

    <filter id="${p}cardShadowOnly" x="-22%" y="-24%" width="144%" height="162%" color-interpolation-filters="sRGB">
      <feGaussianBlur in="SourceAlpha" stdDeviation="11" result="b"/>
      <feOffset in="b" dx="0" dy="8" result="o"/>
      <feFlood flood-color="${t.cardShadowColor}" flood-opacity="${t.cardShadowOp}" result="c"/>
      <feComposite in="c" in2="o" operator="in"/>
    </filter>

    <filter id="${p}iconShadow" x="-28%" y="-24%" width="156%" height="164%" color-interpolation-filters="sRGB">
      <feGaussianBlur in="SourceAlpha" stdDeviation="5.5" result="b"/>
      <feOffset in="b" dx="0" dy="5" result="o"/>
      <feFlood flood-color="#0F172A" flood-opacity="${theme === 'light' ? '0.18' : '0.44'}" result="c"/>
      <feComposite in="c" in2="o" operator="in" result="s"/>
      <feMerge>
        <feMergeNode in="s"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>

    <filter id="${p}softGlow" x="-40%" y="-80%" width="180%" height="260%" color-interpolation-filters="sRGB">
      <feGaussianBlur stdDeviation="4.2" result="blur"/>
      <feMerge>
        <feMergeNode in="blur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>

    <filter id="${p}loopGlow" x="-25%" y="-60%" width="150%" height="220%" color-interpolation-filters="sRGB">
      <feGaussianBlur stdDeviation="5" result="blur"/>
      <feMerge>
        <feMergeNode in="blur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
  </defs>`;
}

function folderGradients(p) {
  const specs = [
    ['blue', '#2563EB', '#1D4ED8', '#5EA8FF', '#2563EB'],
    ['green', '#059669', '#047857', '#34D399', '#059669'],
    ['purple', '#6D28D9', '#5B21B6', '#A78BFA', '#6D28D9'],
    ['sky', '#0284C7', '#0369A1', '#56CCF2', '#0284C7'],
    ['coral', '#EA580C', '#C2410C', '#FB923C', '#EA580C'],
    ['amber', '#D97706', '#B45309', '#FBBF24', '#D97706'],
    ['teal', '#0D9488', '#0F766E', '#2DD4BF', '#0D9488'],
  ];

  return specs
    .map(
      ([name, bt, bb, ft, fb]) => `
    <linearGradient id="${p}fBack_${name}" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${bt}"/>
      <stop offset="100%" stop-color="${bb}"/>
    </linearGradient>
    <linearGradient id="${p}fFront_${name}" x1="12%" y1="0%" x2="88%" y2="100%">
      <stop offset="0%" stop-color="${ft}"/>
      <stop offset="100%" stop-color="${fb}"/>
    </linearGradient>`
    )
    .join('');
}

/**
 * Draw the macOS wallpaper background.
 */
function drawWallpaper(p, theme, w, h, rx) {
  const t = THEMES[theme];
  const rim =
    rx > 0
      ? `<rect x="0.75" y="0.75" width="${w - 1.5}" height="${h - 1.5}" rx="${rx - 0.75}" fill="none" stroke="${t.canvasRim}" stroke-opacity="${t.canvasRimOp}" stroke-width="1.5"/>`
      : '';
  return `
  <g clip-path="url(#${p}canvasClip)">
    <rect x="0" y="0" width="${w}" height="${h}" fill="url(#${p}bgBase)"/>
    <rect x="0" y="0" width="${w}" height="${h}" fill="url(#${p}blob1)"/>
    <rect x="0" y="0" width="${w}" height="${h}" fill="url(#${p}blob2)"/>
    <rect x="0" y="0" width="${w}" height="${h}" fill="url(#${p}blob3)"/>
    <rect x="0" y="0" width="${w}" height="${h}" fill="url(#${p}blob4)"/>
    <rect x="0" y="0" width="${w}" height="${h}" fill="url(#${p}blob5)"/>
  </g>
  ${rim}`;
}

/**
 * Draw a macOS Liquid Glass container panel:
 * 1. Separate shadow path rendered behind (so glass gradient stays 100% unfiltered & banding-free)
 * 2. Translucent glass fill path
 * 3. Specular rim stroke + thin non-zero-height top specular gleam rect
 */
function drawGlassBox(p, x, y, w, h, r, opts = {}) {
  const {
    fillId = `${p}tileFill`,
    rimId = `${p}tileRim`,
    shadowId = `${p}tileShadowOnly`,
    strokeWidth = 1.4,
    showTopSheen = false,
  } = opts;

  const d = smoothRectPath(x, y, w, h, r);
  const sheenW = Math.max(0, w - r * 2.3);
  const sheen =
    showTopSheen && sheenW > 10
      ? `<rect x="${r1(x + r * 1.15)}" y="${r1(y + 0.6)}" width="${r1(sheenW)}" height="1.8" rx="0.9" fill="url(#${p}topSheen)"/>`
      : '';

  return `
  <path d="${d}" fill="#000000" filter="url(#${shadowId})"/>
  <path d="${d}" fill="url(#${fillId})"/>
  <path d="${d}" fill="none" stroke="url(#${rimId})" stroke-width="${strokeWidth}"/>
  ${sheen}`;
}

/**
 * Custom geometric stage glyphs (drawn centered around cx, cy).
 */
function drawInputGlyph(p, theme, cx, cy, scale = 1) {
  const t = THEMES[theme];
  const bar = t.glyphBar;
  const barOp = t.glyphBarOp;
  const accent = t.glyphAccent;
  const ink = t.glyphPrimary;

  return `
  <g transform="translate(${r1(cx)}, ${r1(cy)}) scale(${scale})">
    <!-- Left half: selected text lines + cursor -->
    <g transform="translate(-45, 0)">
      <rect x="-32" y="-26" width="54" height="6.5" rx="3.25" fill="${bar}" fill-opacity="${barOp}"/>
      <rect x="-32" y="-12" width="44" height="6.5" rx="3.25" fill="${bar}" fill-opacity="${barOp}"/>
      <!-- Highlighted selection capsule -->
      <rect x="-10" y="-1.5" width="38" height="14" rx="5" fill="${t.glyphHighlightFill}" fill-opacity="${t.glyphHighlightOp}"/>
      <rect x="-32" y="2" width="20" height="6.5" rx="3.25" fill="${bar}" fill-opacity="${barOp}"/>
      <rect x="-6" y="2" width="30" height="6.5" rx="3.25" fill="${accent}"/>
      <rect x="-32" y="16" width="48" height="6.5" rx="3.25" fill="${bar}" fill-opacity="${barOp}"/>
      <!-- Minimal geometric pointer cursor -->
      <path d="M 10 9 L 10 28 L 15.2 23.2 L 19 30.2 L 22 28.6 L 18.2 21.8 L 24.5 21.6 Z"
            fill="${ink}" stroke="${theme === 'light' ? '#FFFFFF' : '#0F172A'}" stroke-width="1.6" stroke-linejoin="round"/>
    </g>

    <!-- Subtle vertical separator -->
    <line x1="0" y1="-18" x2="0" y2="18" stroke="${bar}" stroke-opacity="${r2(barOp * 0.6)}" stroke-width="1.4" stroke-linecap="round"/>

    <!-- Right half: screenshot reticle -->
    <g transform="translate(43, 0)">
      <rect x="-21" y="-21" width="42" height="42" rx="9" fill="${t.glyphHighlightFill}" fill-opacity="${r2(t.glyphHighlightOp * 0.72)}"/>
      <path d="M -27 -11 L -27 -20 C -27 -24 -24 -27 -20 -27 L -11 -27" fill="none" stroke="${accent}" stroke-width="3.4" stroke-linecap="round"/>
      <path d="M 11 -27 L 20 -27 C 24 -27 27 -24 27 -20 L 27 -11" fill="none" stroke="${accent}" stroke-width="3.4" stroke-linecap="round"/>
      <path d="M 27 11 L 27 20 C 27 24 24 27 20 27 L 11 27" fill="none" stroke="${accent}" stroke-width="3.4" stroke-linecap="round"/>
      <path d="M -11 27 L -20 27 C -24 27 -27 24 -27 20 L -27 11" fill="none" stroke="${accent}" stroke-width="3.4" stroke-linecap="round"/>
      <line x1="-6" y1="0" x2="6" y2="0" stroke="${ink}" stroke-opacity="0.78" stroke-width="2.2" stroke-linecap="round"/>
      <line x1="0" y1="-6" x2="0" y2="6" stroke="${ink}" stroke-opacity="0.78" stroke-width="2.2" stroke-linecap="round"/>
    </g>
  </g>`;
}

function drawAIGlyph(p, theme, cx, cy, scale = 1) {
  const accent = THEMES[theme].glyphAccent;
  const accent2 = THEMES[theme].glyphAccent2;
  const nodeFill = theme === 'light' ? '#FFFFFF' : '#1E2A50';

  return `
  <g transform="translate(${r1(cx)}, ${r1(cy)}) scale(${scale})">
    <circle cx="0" cy="0" r="46" fill="url(#${p}aiAura)"/>
    <line x1="0" y1="0" x2="-34" y2="-22" stroke="url(#${p}aiStar)" stroke-opacity="0.52" stroke-width="2.2" stroke-linecap="round"/>
    <line x1="0" y1="0" x2="36" y2="-18" stroke="url(#${p}aiStar)" stroke-opacity="0.52" stroke-width="2.2" stroke-linecap="round"/>
    <line x1="0" y1="0" x2="-30" y2="25" stroke="url(#${p}aiStar)" stroke-opacity="0.46" stroke-width="2.2" stroke-linecap="round"/>
    <line x1="0" y1="0" x2="32" y2="24" stroke="url(#${p}aiStar)" stroke-opacity="0.46" stroke-width="2.2" stroke-linecap="round"/>

    <circle cx="-34" cy="-22" r="5.2" fill="${nodeFill}" stroke="${accent}" stroke-width="2.4"/>
    <circle cx="36" cy="-18" r="4.6" fill="${nodeFill}" stroke="${accent2}" stroke-width="2.4"/>
    <circle cx="-30" cy="25" r="4.4" fill="${nodeFill}" stroke="${accent}" stroke-width="2.2"/>
    <circle cx="32" cy="24" r="5.2" fill="${nodeFill}" stroke="${accent2}" stroke-width="2.4"/>

    <path d="M 0 -31 C 3.5 -10 10 -3.5 31 0 C 10 3.5 3.5 10 0 31 C -3.5 10 -10 3.5 -31 0 C -10 -3.5 -3.5 -10 0 -31 Z"
          fill="url(#${p}aiStar)"/>
    <path d="M 0 -13 C 1.8 -4.5 4.5 -1.8 13 0 C 4.5 1.8 1.8 4.5 0 13 C -1.8 4.5 -4.5 1.8 -13 0 C -4.5 -1.8 -1.8 -4.5 0 -13 Z"
          fill="#FFFFFF" fill-opacity="0.90"/>
  </g>`;
}

function drawResultGlyph(p, theme, cx, cy, scale = 1) {
  const t = THEMES[theme];
  const bar = t.glyphBar;
  const barOp = t.glyphBarOp;
  const accent = t.glyphAccent;
  const accent2 = t.glyphAccent2;

  return `
  <g transform="translate(${r1(cx)}, ${r1(cy)}) scale(${scale})">
    <g filter="url(#${p}iconShadow)">
      <path d="${smoothRectPath(-60, -34, 120, 68, 15)}"
            fill="${t.glyphPanelFill}" fill-opacity="${t.glyphPanelFillOp}"
            stroke="${t.glyphPanelStroke}" stroke-opacity="${t.glyphPanelStrokeOp}" stroke-width="1.3"/>
    </g>
    <rect x="-44" y="-33.2" width="88" height="1.5" rx="0.75" fill="#FFFFFF" fill-opacity="${theme === 'light' ? '0.92' : '0.36'}"/>

    <rect x="-46" y="-20" width="42" height="6.5" rx="3.25" fill="${t.glyphPrimary}" fill-opacity="${theme === 'light' ? '0.80' : '0.92'}"/>
    <rect x="-46" y="-7.5" width="90" height="5.5" rx="2.75" fill="${bar}" fill-opacity="${barOp}"/>
    <rect x="-46" y="4" width="66" height="9" rx="4.5" fill="url(#${p}arrowGradBox)" fill-opacity="${theme === 'light' ? '0.22' : '0.32'}"/>
    <rect x="-42" y="6.5" width="46" height="4" rx="2" fill="${accent}" fill-opacity="0.90"/>
    <rect x="18" y="19" width="14" height="5.5" rx="2.75" fill="${bar}" fill-opacity="${r2(barOp * 0.95)}"/>
    <rect x="35" y="19" width="11" height="5.5" rx="2.75" fill="${accent2}" fill-opacity="0.75"/>
  </g>`;
}

function drawFollowUpGlyph(p, theme, cx, cy, scale = 1) {
  const t = THEMES[theme];
  const accent = t.glyphAccent;
  const accent2 = t.glyphAccent2;
  const bar = t.glyphBar;
  const barOp = t.glyphBarOp;

  return `
  <g transform="translate(${r1(cx)}, ${r1(cy)}) scale(${scale})">
    <!-- Top: sleek follow-up prompt input pill -->
    <g filter="url(#${p}iconShadow)">
      <rect x="-60" y="-28" width="120" height="30" rx="15"
            fill="${t.glyphPanelFill}" fill-opacity="${t.glyphPanelFillOp}"
            stroke="${t.glyphPanelStroke}" stroke-opacity="${t.glyphPanelStrokeOp}" stroke-width="1.3"/>
    </g>
    <rect x="-46" y="-15.5" width="52" height="5" rx="2.5" fill="${bar}" fill-opacity="${r2(barOp * 1.15)}"/>
    <line x1="11" y1="-19" x2="11" y2="-7" stroke="${accent}" stroke-width="2" stroke-linecap="round"/>
    <circle cx="44" cy="-13" r="10.5" fill="url(#${p}loopTopGrad)"/>
    <path d="M 44 -8.5 L 44 -17.2 M 40.3 -13.6 L 44 -17.4 L 47.7 -13.6"
          fill="none" stroke="#FFFFFF" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>

    <!-- Bottom: Undo curved arrow + revision indicator -->
    <g transform="translate(0, 21)">
      <rect x="-46" y="-13" width="42" height="26" rx="13"
            fill="${t.glyphHighlightFill}" fill-opacity="${r2(t.glyphHighlightOp * 0.78)}"/>
      <!-- Centered counter-clockwise undo arrow -->
      <path d="M -31 -3.5 L -21.5 -3.5 C -16.8 -3.5 -14 -0.8 -14 2.8 C -14 6.2 -16.8 8.5 -21.5 8.5 L -27.5 8.5"
            fill="none" stroke="${accent}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M -27.2 -7.8 L -32.2 -3.5 L -27.2 0.8"
            fill="none" stroke="${accent}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>

      <rect x="4" y="-13" width="42" height="26" rx="13"
            fill="${accent2}" fill-opacity="${theme === 'light' ? '0.13' : '0.22'}"/>
      <path d="M 18 -7.5 C 19 -2.5 20.5 -1 25.5 0 C 20.5 1 19 2.5 18 7.5 C 17 2.5 15.5 1 10.5 0 C 15.5 -1 17 -2.5 18 -7.5 Z"
            fill="${accent2}"/>
      <rect x="28" y="-2.2" width="11" height="4.4" rx="2.2" fill="${accent2}" fill-opacity="0.78"/>
    </g>
  </g>`;
}

/**
 * Draw a macOS-style colored folder icon (78 x 62) with custom geometric glyph.
 */
function drawFolderIcon(p, theme, cx, cy, colorName, glyphType, opts = {}) {
  const { peekDoc = false } = opts;
  const w = 78;
  const h = 62;
  const x = cx - w / 2;
  const y = cy - h / 2;

  const backPath = [
    `M ${r1(x + 11)} ${r1(y)}`,
    `L ${r1(x + 29)} ${r1(y)}`,
    `C ${r1(x + 33.5)} ${r1(y)} ${r1(x + 35.5)} ${r1(y + 4)} ${r1(x + 39)} ${r1(y + 7.5)}`,
    `C ${r1(x + 41)} ${r1(y + 9.5)} ${r1(x + 43)} ${r1(y + 10)} ${r1(x + 46)} ${r1(y + 10)}`,
    `L ${r1(x + w - 11)} ${r1(y + 10)}`,
    `C ${r1(x + w - 4)} ${r1(y + 10)} ${r1(x + w)} ${r1(y + 14)} ${r1(x + w)} ${r1(y + 21)}`,
    `L ${r1(x + w)} ${r1(y + h - 11)}`,
    `C ${r1(x + w)} ${r1(y + h - 4)} ${r1(x + w - 4)} ${r1(y + h)} ${r1(x + w - 11)} ${r1(y + h)}`,
    `L ${r1(x + 11)} ${r1(y + h)}`,
    `C ${r1(x + 4)} ${r1(y + h)} ${r1(x)} ${r1(y + h - 4)} ${r1(x)} ${r1(y + h - 11)}`,
    `L ${r1(x)} ${r1(y + 11)}`,
    `C ${r1(x)} ${r1(y + 4)} ${r1(x + 4)} ${r1(y)} ${r1(x + 11)} ${r1(y)}`,
    'Z',
  ].join(' ');

  const docSheet = peekDoc
    ? `<rect x="${r1(x + 12)}" y="${r1(y + 5.5)}" width="${r1(w - 24)}" height="16" rx="4.5" fill="#FFFFFF" fill-opacity="0.94" stroke="#E2E8F0" stroke-width="0.8"/>`
    : '';

  const frontY = y + 14.5;
  const frontH = h - 14.5;
  const frontPath = smoothRectPath(x, frontY, w, frontH, 11.5);

  const gcx = cx;
  const gcy = frontY + frontH / 2 + 0.5;
  const glyph = drawFolderGlyph(glyphType, gcx, gcy);

  return `
  <g filter="url(#${p}iconShadow)">
    <path d="${backPath}" fill="url(#${p}fBack_${colorName})"/>
    ${docSheet}
    <path d="${frontPath}" fill="url(#${p}fFront_${colorName})"/>
    <path d="${frontPath}" fill="none" stroke="#FFFFFF" stroke-opacity="0.34" stroke-width="1.1"/>
    <rect x="${r1(x + 12)}" y="${r1(frontY + 0.6)}" width="${r1(w - 24)}" height="1.5" rx="0.75" fill="#FFFFFF" fill-opacity="0.56"/>
    ${glyph}
  </g>`;
}

/**
 * Draw the frosted dashed "+" folder icon for the add-tool card.
 */
function drawPlusFolderIcon(p, theme, cx, cy) {
  const t = THEMES[theme];
  const w = 78;
  const h = 62;
  const x = cx - w / 2;
  const y = cy - h / 2;

  const outline = [
    `M ${r1(x + 11)} ${r1(y)}`,
    `L ${r1(x + 29)} ${r1(y)}`,
    `C ${r1(x + 33.5)} ${r1(y)} ${r1(x + 35.5)} ${r1(y + 4)} ${r1(x + 39)} ${r1(y + 7.5)}`,
    `C ${r1(x + 41)} ${r1(y + 9.5)} ${r1(x + 43)} ${r1(y + 10)} ${r1(x + 46)} ${r1(y + 10)}`,
    `L ${r1(x + w - 11)} ${r1(y + 10)}`,
    `C ${r1(x + w - 4)} ${r1(y + 10)} ${r1(x + w)} ${r1(y + 14)} ${r1(x + w)} ${r1(y + 21)}`,
    `L ${r1(x + w)} ${r1(y + h - 11)}`,
    `C ${r1(x + w)} ${r1(y + h - 4)} ${r1(x + w - 4)} ${r1(y + h)} ${r1(x + w - 11)} ${r1(y + h)}`,
    `L ${r1(x + 11)} ${r1(y + h)}`,
    `C ${r1(x + 4)} ${r1(y + h)} ${r1(x)} ${r1(y + h - 4)} ${r1(x)} ${r1(y + h - 11)}`,
    `L ${r1(x)} ${r1(y + 11)}`,
    `C ${r1(x)} ${r1(y + 4)} ${r1(x + 4)} ${r1(y)} ${r1(x + 11)} ${r1(y)}`,
    'Z',
  ].join(' ');

  const gcy = cy + 4.5;
  return `
  <g>
    <path d="${outline}" fill="${t.plusFill}" fill-opacity="${t.plusFillOp}"
          stroke="${t.plusStroke}" stroke-opacity="${t.plusStrokeOp}"
          stroke-width="1.9" stroke-dasharray="6 5" stroke-linejoin="round"/>
    <line x1="${r1(cx - 10.5)}" y1="${r1(gcy)}" x2="${r1(cx + 10.5)}" y2="${r1(gcy)}"
          stroke="${t.plusGlyph}" stroke-width="3" stroke-linecap="round"/>
    <line x1="${r1(cx)}" y1="${r1(gcy - 10.5)}" x2="${r1(cx)}" y2="${r1(gcy + 10.5)}"
          stroke="${t.plusGlyph}" stroke-width="3" stroke-linecap="round"/>
  </g>`;
}

/**
 * Simple custom geometric glyphs embossed in white on each tool folder.
 */
function drawFolderGlyph(type, cx, cy) {
  switch (type) {
    case 'globe':
      return `
      <g transform="translate(${r1(cx)}, ${r1(cy)})" fill="none" stroke="#FFFFFF" stroke-opacity="0.96" stroke-width="2.1" stroke-linecap="round">
        <circle cx="0" cy="0" r="14"/>
        <ellipse cx="0" cy="0" rx="6.6" ry="14"/>
        <line x1="-13.6" y1="0" x2="13.6" y2="0"/>
        <path d="M -11.4 -7 Q 0 -4.2 11.4 -7"/>
        <path d="M -11.4 7 Q 0 4.2 11.4 7"/>
      </g>`;

    case 'check':
      return `
      <g transform="translate(${r1(cx)}, ${r1(cy)})" fill="none" stroke="#FFFFFF" stroke-opacity="0.96" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="0" cy="0" r="14" stroke-width="2" stroke-opacity="0.44"/>
        <path d="M -7.2 0.8 L -2 6 L 8 -5.5" stroke-width="3.2"/>
      </g>`;

    case 'sigma':
      return `
      <g transform="translate(${r1(cx)}, ${r1(cy)})" fill="none" stroke="#FFFFFF" stroke-opacity="0.96" stroke-width="2.9" stroke-linecap="round" stroke-linejoin="round">
        <path d="M 9.5 -10.5 L -9.5 -10.5 L 1.2 0 L -9.5 10.5 L 9.5 10.5"/>
        <line x1="9.5" y1="-10.5" x2="9.5" y2="-7.5" stroke-width="2.6"/>
        <line x1="9.5" y1="10.5" x2="9.5" y2="7.5" stroke-width="2.6"/>
      </g>`;

    case 'braces':
      return `
      <g transform="translate(${r1(cx)}, ${r1(cy)})" fill="none" stroke="#FFFFFF" stroke-opacity="0.96" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M -5 -11.5 C -9.5 -11.5 -10 -8.5 -10 -5.2 C -10 -2.2 -11.2 -0.5 -13.5 0 C -11.2 0.5 -10 2.2 -10 5.2 C -10 8.5 -9.5 11.5 -5 11.5"/>
        <path d="M 5 -11.5 C 9.5 -11.5 10 -8.5 10 -5.2 C 10 -2.2 11.2 -0.5 13.5 0 C 11.2 0.5 10 2.2 10 5.2 C 10 8.5 9.5 11.5 5 11.5"/>
        <circle cx="-2.4" cy="0" r="1.7" fill="#FFFFFF" stroke="none"/>
        <circle cx="2.8" cy="0" r="1.7" fill="#FFFFFF" stroke="none"/>
      </g>`;

    case 'lines':
      return `
      <g transform="translate(${r1(cx)}, ${r1(cy)})" fill="#FFFFFF" fill-opacity="0.96">
        <rect x="-13" y="-9.5" width="26" height="3.6" rx="1.8"/>
        <rect x="-13" y="-1.8" width="21" height="3.6" rx="1.8"/>
        <rect x="-13" y="5.9" width="15" height="3.6" rx="1.8"/>
      </g>`;

    case 'sliders':
      return `
      <g transform="translate(${r1(cx)}, ${r1(cy)})" stroke="#FFFFFF" stroke-opacity="0.96" stroke-linecap="round">
        <line x1="-13" y1="-8.5" x2="13" y2="-8.5" stroke-width="2.3" stroke-opacity="0.70"/>
        <line x1="-13" y1="0" x2="13" y2="0" stroke-width="2.3" stroke-opacity="0.70"/>
        <line x1="-13" y1="8.5" x2="13" y2="8.5" stroke-width="2.3" stroke-opacity="0.70"/>
        <circle cx="-4.5" cy="-8.5" r="3.4" fill="#FFFFFF" stroke="none"/>
        <circle cx="5.5" cy="0" r="3.4" fill="#FFFFFF" stroke="none"/>
        <circle cx="-2" cy="8.5" r="3.4" fill="#FFFFFF" stroke="none"/>
      </g>`;

    case 'bulb':
      return `
      <g transform="translate(${r1(cx)}, ${r1(cy - 0.5)})" fill="none" stroke="#FFFFFF" stroke-opacity="0.96" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
        <path d="M -5.2 5.5 C -5.2 1.8 -10.5 -0.2 -10.5 -5.5 A 10.5 10.5 0 1 1 10.5 -5.5 C 10.5 -0.2 5.2 1.8 5.2 5.5 Z"/>
        <line x1="-4.6" y1="9.6" x2="4.6" y2="9.6"/>
        <line x1="-2.8" y1="13.4" x2="2.8" y2="13.4"/>
      </g>`;

    case 'table':
      return `
      <g transform="translate(${r1(cx)}, ${r1(cy)})" fill="none" stroke="#FFFFFF" stroke-opacity="0.96" stroke-width="2.1" stroke-linejoin="round">
        <rect x="-13.5" y="-10.5" width="27" height="21" rx="3" fill="#FFFFFF" fill-opacity="0.10"/>
        <path d="M -13.5 -3.5 L 13.5 -3.5" stroke-width="2.4"/>
        <path d="M -13.5 3.5 L 13.5 3.5" stroke-opacity="0.70"/>
        <path d="M -4.5 -10.5 L -4.5 10.5 M 4.5 -10.5 L 4.5 10.5" stroke-opacity="0.70"/>
      </g>`;

    default:
      return '';
  }
}

/**
 * Draw a horizontal softly glowing connector arrow between two tiles.
 * Uses a single compound <path> (non-zero 2D bbox) so objectBoundingBox gradients always render.
 */
function drawStraightArrow(p, x1, x2, y) {
  const tipX = x2 - 2;
  const d = [
    `M ${r1(x1)} ${r1(y)} L ${r1(tipX - 2)} ${r1(y)}`,
    `M ${r1(tipX - 10.5)} ${r1(y - 6.8)} L ${r1(tipX)} ${r1(y)} L ${r1(tipX - 10.5)} ${r1(y + 6.8)}`,
  ].join(' ');
  return `
  <g filter="url(#${p}softGlow)">
    <path d="${d}" fill="none" stroke="url(#${p}arrowGradBox)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
  </g>`;
}

/**
 * Draw the curved follow-up loop:
 * Upper arc from Result top -> Follow-up top;
 * Lower arc from Follow-up bottom -> Result bottom.
 */
function drawFollowUpLoop(p, theme, resCx, folCx, tileTop, tileBot, lift) {
  const t = THEMES[theme];
  const startX = resCx + 24;
  const endX = folCx - 24;
  const span = endX - startX;

  const yTopStart = tileTop - 4;
  const yTopCtrl = tileTop - lift;
  const yTopEnd = tileTop - 7;

  const yBotStart = tileBot + 4;
  const yBotCtrl = tileBot + lift;
  const yBotEnd = tileBot + 7;

  const topArrow = angledArrowhead(
    endX - span * 0.22,
    yTopCtrl,
    endX,
    yTopEnd,
    10.5,
    0.58
  );

  const botArrow = angledArrowhead(
    startX + span * 0.22,
    yBotCtrl,
    startX,
    yBotEnd,
    10.5,
    0.58
  );

  return `
  <g filter="url(#${p}loopGlow)">
    <!-- Result -> Follow-up upper curved arc -->
    <circle cx="${r1(startX)}" cy="${r1(yTopStart)}" r="3.2" fill="${t.loopStart}"/>
    <path d="M ${r1(startX)} ${r1(yTopStart)} C ${r1(startX + span * 0.22)} ${r1(yTopCtrl)}, ${r1(endX - span * 0.22)} ${r1(yTopCtrl)}, ${r1(endX)} ${r1(yTopEnd)}"
          fill="none" stroke="url(#${p}loopTopGrad)" stroke-width="3" stroke-linecap="round"/>
    <path d="${topArrow}" fill="none" stroke="url(#${p}loopTopGrad)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>

    <!-- Follow-up -> Result lower curved return arc -->
    <circle cx="${r1(endX)}" cy="${r1(yBotStart)}" r="3.2" fill="${t.loopEnd}"/>
    <path d="M ${r1(endX)} ${r1(yBotStart)} C ${r1(endX - span * 0.22)} ${r1(yBotCtrl)}, ${r1(startX + span * 0.22)} ${r1(yBotCtrl)}, ${r1(startX)} ${r1(yBotEnd)}"
          fill="none" stroke="url(#${p}loopBotGrad)" stroke-width="3" stroke-linecap="round"/>
    <path d="${botArrow}" fill="none" stroke="url(#${p}loopBotGrad)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
  </g>`;
}

function angledArrowhead(fromX, fromY, tipX, tipY, len, halfAngle) {
  const angle = Math.atan2(tipY - fromY, tipX - fromX);
  const lx = tipX - len * Math.cos(angle - halfAngle);
  const ly = tipY - len * Math.sin(angle - halfAngle);
  const rx = tipX - len * Math.cos(angle + halfAngle);
  const ry = tipY - len * Math.sin(angle + halfAngle);
  return `M ${r1(lx)} ${r1(ly)} L ${r1(tipX)} ${r1(tipY)} L ${r1(rx)} ${r1(ry)}`;
}

/**
 * Small crisp pill badge (for "Built in" and "tool.json").
 */
function drawPill(cx, y, label, opts) {
  const { bg, bgOp, stroke, strokeOp, textFill, font, fontSize = 13 } = opts;
  const tw = measureText(font, label, fontSize);
  const padX = 11;
  const pw = Math.max(tw + padX * 2, 54);
  const ph = 24;
  const px = cx - pw / 2;
  const py = y;
  const tp = textPath(font, label, cx, py + 16.4, fontSize, {
    align: 'center',
    fill: textFill,
  });

  return `
  <g>
    <rect x="${r1(px)}" y="${r1(py)}" width="${r1(pw)}" height="${ph}" rx="12"
          fill="${bg}" fill-opacity="${bgOp}"
          stroke="${stroke}" stroke-opacity="${strokeOp}" stroke-width="1"/>
    ${tp.svg}
  </g>`;
}

/**
 * Mini geometric crystal icon for Toolery core header & social preview lockup.
 */
function drawBrandIcon(p, x, y, size) {
  const r = size * 0.24;
  const cx = x + size / 2;
  const cy = y + size / 2;
  const s = size / 56;
  return `
  <g filter="url(#${p}iconShadow)">
    <path d="${smoothRectPath(x, y, size, size, r)}" fill="url(#${p}brandBadge)"/>
    <path d="${smoothRectPath(x, y, size, size, r)}" fill="none" stroke="#FFFFFF" stroke-opacity="0.38" stroke-width="${r2(1.4 * s)}"/>
    <g transform="translate(${r1(cx)}, ${r1(cy)}) scale(${r2(s)})">
      <path d="M -17 -10 C -17 -13 -14 -14.5 -11.5 -13 L -4 -8.2 C -2.5 -7.2 -2.5 -4.8 -4.2 -4.2 L -13.5 -5.8 C -15.5 -6.1 -17 -7.8 -17 -10 Z"
            fill="#FFFFFF" fill-opacity="0.82"/>
      <path d="M -17 10 C -17 13 -14 14.5 -11.5 13 L -4 8.2 C -2.5 7.2 -2.5 4.8 -4.2 4.2 L -13.5 5.8 C -15.5 6.1 -17 7.8 -17 10 Z"
            fill="#FFFFFF" fill-opacity="0.72"/>
      <path d="M 4 -6.8 C 2.5 -7.6 2.8 -9.6 4.5 -10.1 L 17 -3.2 C 18.2 -2.5 18.5 -1.3 18.5 0 C 18.5 1.3 18.2 2.5 17 3.2 L 4.5 10.1 C 2.8 9.6 2.5 7.6 4 6.8 L 11.5 1.5 C 12.2 1 12.2 -1 11.5 -1.5 Z"
            fill="#FFFFFF" fill-opacity="0.95"/>
      <path d="M 0 -10 C 0.8 -3.2 3.2 -0.8 10 0 C 3.2 0.8 0.8 3.2 0 10 C -0.8 3.2 -3.2 0.8 -10 0 C -3.2 -0.8 -0.8 -3.2 0 -10 Z"
            fill="#FFFFFF"/>
    </g>
  </g>`;
}

/**
 * Generate main how-it-works SVG (1600 x 800) for light or dark theme.
 */
function buildHowItWorksSVG(theme) {
  const t = THEMES[theme];
  const p = theme === 'light' ? 'l_' : 'd_';
  const W = 1600;
  const H = 800;

  // Hero panel geometry
  const heroX = 64;
  const heroY = 38;
  const heroW = 1472;
  const heroH = 420; // bottom = 458

  // 4 equal stage tiles inside hero (52 + 282*4 + 80*3 + 52 = 1472)
  const tileW = 282;
  const tileH = 222;
  const tileY = 148; // bottom = 370
  const tileXs = [116, 478, 840, 1202];
  const tileCxs = tileXs.map((x) => x + tileW / 2);

  const stages = [
    {
      title: 'Input',
      caption: 'Text or screenshot',
      glyph: (cx, cy) => drawInputGlyph(p, theme, cx, cy, 1.0),
    },
    {
      title: 'AI',
      caption: 'Your own provider',
      glyph: (cx, cy) => drawAIGlyph(p, theme, cx, cy, 1.0),
    },
    {
      title: 'Result',
      caption: 'Rendered in a panel',
      glyph: (cx, cy) => drawResultGlyph(p, theme, cx, cy, 1.0),
    },
    {
      title: 'Follow-up',
      caption: 'Ask, revise, undo',
      glyph: (cx, cy) => drawFollowUpGlyph(p, theme, cx, cy, 1.0),
      isFollowUp: true,
    },
  ];

  // Community tools row (7 cards spanning x=64..1536, exact 1472px width)
  const cardW = 194;
  const cardH = 192;
  const cardY = 556; // bottom = 748
  const cardGap = 19;
  const cardXs = Array.from({ length: 7 }, (_, i) => heroX + i * (cardW + cardGap));
  const cardCxs = cardXs.map((x) => x + cardW / 2);

  const tools = [
    { name: 'Translate', color: 'blue', glyph: 'globe', pill: 'Built in' },
    { name: 'English grammar', color: 'green', glyph: 'check', pill: 'Built in' },
    { name: 'Formula → LaTeX', color: 'purple', glyph: 'sigma', pill: 'Built in' },
    { name: 'Explain', color: 'coral', glyph: 'bulb', pill: 'Built in' },
    { name: 'Extract table', color: 'teal', glyph: 'table', pill: 'Built in' },
    { name: 'Your tool', color: 'sky', glyph: 'braces', peekDoc: true, pill: 'tool.json', isManifest: true },
    { name: 'Your tool', isPlus: true },
  ];

  // Header text inside hero panel
  const heroTitle = textPath(fonts.semibold, 'Toolery core', heroX + 78, heroY + 49, 23, {
    fill: t.textPrimary,
    letterSpacing: -0.35,
  });

  // Community tools label above the bus rail on the left
  const commLabel = textPath(fonts.semibold, 'Tools', heroX + 6, 498, 20, {
    fill: t.textPrimary,
    letterSpacing: -0.25,
  });

  // Render stage tiles
  const stageMarkup = stages
    .map((st, idx) => {
      const tx = tileXs[idx];
      const cx = tileCxs[idx];
      const box = drawGlassBox(p, tx, tileY, tileW, tileH, 24, {
        fillId: st.isFollowUp ? `${p}tileFollowFill` : `${p}tileFill`,
        rimId: `${p}tileRim`,
        shadowId: `${p}tileShadowOnly`,
        strokeWidth: 1.3,
        showTopSheen: true,
      });

      const titleSvg = textPath(fonts.semibold, st.title, cx, tileY + 162, 22, {
        align: 'center',
        fill: t.textPrimary,
        letterSpacing: -0.3,
      }).svg;

      const capSvg = textPath(fonts.regular, st.caption, cx, tileY + 190, 15.5, {
        align: 'center',
        fill: t.textSecondary,
        letterSpacing: -0.1,
      }).svg;

      return `
    <g>
      ${box}
      ${st.glyph(cx, tileY + 72)}
      ${titleSvg}
      ${capSvg}
    </g>`;
    })
    .join('\n');

  // Straight glowing arrows between Input -> AI -> Result
  const arrowY = tileY + tileH / 2 - 4;
  const arrowsMarkup = [
    drawStraightArrow(p, tileXs[0] + tileW + 14, tileXs[1] - 12, arrowY),
    drawStraightArrow(p, tileXs[1] + tileW + 14, tileXs[2] - 12, arrowY),
  ].join('\n');

  // Follow-up curved loop around Result <-> Follow-up
  const loopMarkup = drawFollowUpLoop(p, theme, tileCxs[2], tileCxs[3], tileY, tileY + tileH, 62);

  // Bus connector rising from the 7 community tool cards into Toolery core
  const railY = 518;
  const busCenterX = 800;
  const heroBotY = heroY + heroH;
  const stemPaths = cardCxs
    .map((cx, i) => {
      const dist = Math.abs(cx - busCenterX) / 640;
      const op = r2(Math.max(0.24, 0.58 - dist * 0.30));
      if (i === 3) {
        return `<line x1="${r1(cx)}" y1="${cardY}" x2="${r1(cx)}" y2="${railY}" stroke="${t.busStroke}" stroke-opacity="${op}" stroke-width="2" stroke-linecap="round"/>`;
      }
      const dir = cx < busCenterX ? 1 : -1;
      const cornerR = 14;
      return `<path d="M ${r1(cx)} ${cardY} L ${r1(cx)} ${railY + cornerR} Q ${r1(cx)} ${railY} ${r1(cx + dir * cornerR)} ${railY}" fill="none" stroke="${t.busStroke}" stroke-opacity="${op}" stroke-width="2" stroke-linecap="round"/>`;
    })
    .join('\n');

  const busMarkup = `
  <g>
    <!-- Horizontal converging bus rail (userSpaceOnUse gradient) -->
    <line x1="${r1(cardCxs[0] + 14)}" y1="${railY}" x2="${r1(cardCxs[6] - 14)}" y2="${railY}"
          stroke="url(#${p}busHoriz)" stroke-width="2" stroke-linecap="round"/>
    ${stemPaths}
    <!-- Glowing central upward connector entering Toolery core -->
    <g filter="url(#${p}softGlow)">
      <path d="M ${busCenterX} ${railY} L ${busCenterX} ${heroBotY + 10} M ${busCenterX - 7.5} ${heroBotY + 19} L ${busCenterX} ${heroBotY + 9} L ${busCenterX + 7.5} ${heroBotY + 19}"
            fill="none" stroke="url(#${p}busVert)" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
    </g>
  </g>`;

  // Render 7 community tool cards (uniform baseline alignment across all 7 titles!)
  const cardsMarkup = tools
    .map((tool, i) => {
      const x = cardXs[i];
      const cx = cardCxs[i];
      const box = drawGlassBox(p, x, cardY, cardW, cardH, 22, {
        fillId: `${p}cardFill`,
        rimId: `${p}cardRim`,
        shadowId: `${p}cardShadowOnly`,
        strokeWidth: 1.25,
        showTopSheen: true,
      });

      const icon = tool.isPlus
        ? drawPlusFolderIcon(p, theme, cx, cardY + 62)
        : drawFolderIcon(p, theme, cx, cardY + 62, tool.color, tool.glyph, {
            peekDoc: tool.peekDoc,
          });

      const titleSvg = textPath(fonts.semibold, tool.name, cx, cardY + 134, 17, {
        align: 'center',
        fill: t.textPrimary,
        letterSpacing: -0.22,
      }).svg;

      let pillSvg = '';
      if (tool.pill) {
        pillSvg = drawPill(cx, cardY + 149, tool.pill, {
          bg: tool.isManifest ? t.manifestBg : t.exampleBg,
          bgOp: tool.isManifest ? t.manifestBgOp : t.exampleBgOp,
          stroke: tool.isManifest ? t.manifestStroke : t.exampleStroke,
          strokeOp: tool.isManifest ? t.manifestStrokeOp : t.exampleStrokeOp,
          textFill: tool.isManifest ? t.manifestText : t.exampleText,
          font: fonts.medium,
          fontSize: tool.isManifest ? 13 : 12.5,
        });
      }

      return `
    <g>
      ${box}
      ${icon}
      ${titleSvg}
      ${pillSvg}
    </g>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  ${buildDefs(theme, p, W, H, 28)}
  ${drawWallpaper(p, theme, W, H, 28)}

  <!-- Hero Glass Panel: Toolery core -->
  ${drawGlassBox(p, heroX, heroY, heroW, heroH, 34, {
    fillId: `${p}heroFill`,
    rimId: `${p}heroRim`,
    shadowId: `${p}heroShadowOnly`,
    strokeWidth: 1.5,
    showTopSheen: true,
  })}

  <!-- Toolery core header lockup -->
  ${drawBrandIcon(p, heroX + 34, heroY + 24, 32)}
  ${heroTitle.svg}

  <!-- Pipeline connectors and Follow-up loop -->
  ${arrowsMarkup}
  ${loopMarkup}

  <!-- 4 Core Stage Tiles -->
  ${stageMarkup}

  <!-- Community tools converging connector -->
  ${busMarkup}

  <!-- Community tools group label -->
  ${commLabel.svg}

  <!-- 7 Community Tool Cards -->
  ${cardsMarkup}
</svg>
`;
}

/**
 * Generate GitHub Social Preview SVG (1280 x 640, light style, central 1200 x 560 safe zone).
 */
function buildSocialPreviewSVG() {
  const theme = 'light';
  const t = THEMES[theme];
  const p = 'sp_';
  const W = 1280;
  const H = 640;

  // Brand lockup centered at top (safe zone: x=40..1240, y=40..600)
  const titleFont = fonts.displayBold;
  const titleText = 'Toolery';
  const titleSize = 58;
  const titleW = measureText(titleFont, titleText, titleSize, -1.2);
  const iconSize = 56;
  const lockupGap = 18;
  const lockupW = iconSize + lockupGap + titleW;
  const lockupX = (W - lockupW) / 2;
  const lockupY = 76;

  const titleSvg = textPath(titleFont, titleText, lockupX + iconSize + lockupGap, lockupY + 49, titleSize, {
    fill: t.textPrimary,
    letterSpacing: -1.2,
  }).svg;

  const taglineText = 'Build your own AI tools for the Mac. Share them with everyone.';
  const taglineSvg = textPath(fonts.medium, taglineText, W / 2, 184, 24, {
    align: 'center',
    fill: t.textSecondary,
    letterSpacing: -0.35,
  }).svg;

  // Simplified Hero Pipeline Panel (centered inside 1200x560 safe zone)
  const heroX = 76;
  const heroY = 230;
  const heroW = 1128; // x=76..1204 (inside 40..1240)
  const heroH = 336;  // y=230..566 (inside 40..600)

  // 4 compact glass stage tiles inside hero (36 + 219*4 + 60*3 + 36 = 1128)
  const tileW = 219;
  const tileH = 182;
  const tileY = heroY + 78; // 308..490
  const tileXs = [heroX + 36, heroX + 36 + 279, heroX + 36 + 558, heroX + 36 + 837];
  const tileCxs = tileXs.map((x) => x + tileW / 2);

  const stages = [
    { title: 'Input', glyph: (cx, cy) => drawInputGlyph(p, theme, cx, cy, 0.86) },
    { title: 'AI', glyph: (cx, cy) => drawAIGlyph(p, theme, cx, cy, 0.88) },
    { title: 'Result', glyph: (cx, cy) => drawResultGlyph(p, theme, cx, cy, 0.86) },
    { title: 'Follow-up', glyph: (cx, cy) => drawFollowUpGlyph(p, theme, cx, cy, 0.84), isFollowUp: true },
  ];

  const stageMarkup = stages
    .map((st, idx) => {
      const tx = tileXs[idx];
      const cx = tileCxs[idx];
      const box = drawGlassBox(p, tx, tileY, tileW, tileH, 22, {
        fillId: st.isFollowUp ? `${p}tileFollowFill` : `${p}tileFill`,
        rimId: `${p}tileRim`,
        shadowId: `${p}tileShadowOnly`,
        strokeWidth: 1.3,
        showTopSheen: true,
      });

      const stTitle = textPath(fonts.semibold, st.title, cx, tileY + 150, 21, {
        align: 'center',
        fill: t.textPrimary,
        letterSpacing: -0.3,
      }).svg;

      return `
    <g>
      ${box}
      ${st.glyph(cx, tileY + 68)}
      ${stTitle}
    </g>`;
    })
    .join('\n');

  const arrowY = tileY + tileH / 2 - 4;
  const arrowsMarkup = [
    drawStraightArrow(p, tileXs[0] + tileW + 10, tileXs[1] - 9, arrowY),
    drawStraightArrow(p, tileXs[1] + tileW + 10, tileXs[2] - 9, arrowY),
  ].join('\n');

  const loopMarkup = drawFollowUpLoop(p, theme, tileCxs[2], tileCxs[3], tileY, tileY + tileH, 52);

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  ${buildDefs(theme, p, W, H, 0)}
  ${drawWallpaper(p, theme, W, H, 0)}

  <!-- Top Brand Lockup -->
  ${drawBrandIcon(p, lockupX, lockupY, iconSize)}
  ${titleSvg}
  ${taglineSvg}

  <!-- Simplified Core Pipeline Panel -->
  ${drawGlassBox(p, heroX, heroY, heroW, heroH, 32, {
    fillId: `${p}heroFill`,
    rimId: `${p}heroRim`,
    shadowId: `${p}heroShadowOnly`,
    strokeWidth: 1.5,
    showTopSheen: true,
  })}

  ${arrowsMarkup}
  ${loopMarkup}
  ${stageMarkup}
</svg>
`;
}

function renderPng(svgString, width, outPath) {
  const resvg = new Resvg(svgString, {
    fitTo: { mode: 'width', value: width },
  });
  const rendered = resvg.render();
  const pngBuffer = rendered.asPng();
  fs.writeFileSync(outPath, pngBuffer);
  return { width: rendered.width, height: rendered.height, bytes: pngBuffer.length };
}

function main() {
  const outDir = path.join(__dirname, '..');
  const outputs = [
    ['how-it-works-light.svg', buildHowItWorksSVG('light')],
    ['how-it-works-dark.svg', buildHowItWorksSVG('dark')],
  ];
  for (const [name, svg] of outputs) {
    fs.writeFileSync(path.join(outDir, name), svg, 'utf8');
    console.log(`${name} (${Buffer.byteLength(svg)} bytes)`);
  }
  const social = renderPng(buildSocialPreviewSVG(), 1280, path.join(outDir, 'social-preview.png'));
  console.log(`social-preview.png (${social.width}x${social.height}, ${social.bytes} bytes)`);
}

main();
