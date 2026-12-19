const windowInfo = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();

const screenW = windowInfo.windowWidth || windowInfo.screenWidth || 375;
const screenH = windowInfo.windowHeight || windowInfo.screenHeight || 667;
const rawDpr = windowInfo.pixelRatio || 2;
const dpr = Math.min(Math.max(rawDpr, 1), 3);

GameGlobal.canvas = wx.createCanvas();
GameGlobal.canvas.width = Math.round(screenW * dpr);
GameGlobal.canvas.height = Math.round(screenH * dpr);

const safeArea = windowInfo.safeArea || { top: 20, bottom: screenH, left: 0, right: screenW };
let menuRect = null;
try {
  if (wx.getMenuButtonBoundingClientRect) {
    menuRect = wx.getMenuButtonBoundingClientRect();
  }
} catch (e) {
  menuRect = null;
}

export const SCREEN_WIDTH = screenW;
export const SCREEN_HEIGHT = screenH;
export const DPR = dpr;
export const SAFE_TOP = Math.max(safeArea.top || 0, 12);
export const SAFE_BOTTOM = Math.max(screenH - (safeArea.bottom || screenH), 10);
export const CAPSULE_RECT = (menuRect && menuRect.bottom > 0)
  ? menuRect
  : { top: SAFE_TOP + 4, bottom: SAFE_TOP + 38, left: screenW - 140, right: screenW - 10, width: 130, height: 34 };
export const HUD_TOP = Math.max(SAFE_TOP + 44, CAPSULE_RECT.bottom + 8);
