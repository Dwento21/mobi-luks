const DEFAULT_NORMALIZATION_OPTIONS = {
  size: 1400,
  paddingRatio: 0.08,
  background: '#ffffff',
  outputType: 'image/jpeg',
  quality: 0.92,
  edgeColorThreshold: 28,
  edgeAlphaThreshold: 20,
  edgeContentRatio: 0.008,
};

function createCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new window.Image();

    try {
      const parsed = new URL(String(src || ''), window.location.origin);
      if (parsed.origin !== window.location.origin && !String(src || '').startsWith('data:')) {
        image.crossOrigin = 'anonymous';
      }
    } catch {
      image.crossOrigin = 'anonymous';
    }

    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('image_load_failed'));
    image.src = String(src || '');
  });
}

function averageBackgroundColor(imageData, width, height) {
  const samplePoints = [
    [0, 0],
    [Math.max(0, width - 1), 0],
    [0, Math.max(0, height - 1)],
    [Math.max(0, width - 1), Math.max(0, height - 1)],
  ];

  const background = { r: 0, g: 0, b: 0, a: 0 };

  samplePoints.forEach(([x, y]) => {
    const index = (y * width + x) * 4;
    background.r += imageData[index];
    background.g += imageData[index + 1];
    background.b += imageData[index + 2];
    background.a += imageData[index + 3];
  });

  return {
    r: background.r / samplePoints.length,
    g: background.g / samplePoints.length,
    b: background.b / samplePoints.length,
    a: background.a / samplePoints.length,
  };
}

function isBackgroundPixel(imageData, index, background, options) {
  const alpha = imageData[index + 3];

  if (background.a < options.edgeAlphaThreshold && alpha < options.edgeAlphaThreshold) {
    return true;
  }

  if (Math.abs(alpha - background.a) > options.edgeAlphaThreshold) {
    return false;
  }

  const redDelta = Math.abs(imageData[index] - background.r);
  const greenDelta = Math.abs(imageData[index + 1] - background.g);
  const blueDelta = Math.abs(imageData[index + 2] - background.b);

  return redDelta + greenDelta + blueDelta <= options.edgeColorThreshold * 3;
}

function rowHasContent(imageData, width, y, background, options) {
  const minContentPixels = Math.max(3, Math.floor(width * options.edgeContentRatio));
  let contentPixels = 0;

  for (let x = 0; x < width; x += 1) {
    const index = (y * width + x) * 4;
    if (!isBackgroundPixel(imageData, index, background, options)) {
      contentPixels += 1;
      if (contentPixels >= minContentPixels) {
        return true;
      }
    }
  }

  return false;
}

function columnHasContent(imageData, width, height, x, background, options) {
  const minContentPixels = Math.max(3, Math.floor(height * options.edgeContentRatio));
  let contentPixels = 0;

  for (let y = 0; y < height; y += 1) {
    const index = (y * width + x) * 4;
    if (!isBackgroundPixel(imageData, index, background, options)) {
      contentPixels += 1;
      if (contentPixels >= minContentPixels) {
        return true;
      }
    }
  }

  return false;
}

function findTrimBounds(imageData, width, height, options) {
  const background = averageBackgroundColor(imageData, width, height);
  let top = 0;
  let bottom = height - 1;
  let left = 0;
  let right = width - 1;

  while (top < bottom && !rowHasContent(imageData, width, top, background, options)) {
    top += 1;
  }

  while (bottom > top && !rowHasContent(imageData, width, bottom, background, options)) {
    bottom -= 1;
  }

  while (left < right && !columnHasContent(imageData, width, height, left, background, options)) {
    left += 1;
  }

  while (right > left && !columnHasContent(imageData, width, height, right, background, options)) {
    right -= 1;
  }

  return {
    x: left,
    y: top,
    width: Math.max(1, right - left + 1),
    height: Math.max(1, bottom - top + 1),
  };
}

export async function normalizeProductImageSource(source, overrides = {}) {
  const src = String(source || '').trim();
  if (!src || typeof window === 'undefined') {
    return src;
  }

  const options = { ...DEFAULT_NORMALIZATION_OPTIONS, ...overrides };
  const image = await loadImage(src);
  const sourceWidth = Math.max(1, image.naturalWidth || image.width || options.size);
  const sourceHeight = Math.max(1, image.naturalHeight || image.height || options.size);

  const sourceCanvas = createCanvas(sourceWidth, sourceHeight);
  const sourceContext = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!sourceContext) {
    return src;
  }

  sourceContext.drawImage(image, 0, 0, sourceWidth, sourceHeight);

  let trimBounds = {
    x: 0,
    y: 0,
    width: sourceWidth,
    height: sourceHeight,
  };

  try {
    const sourceData = sourceContext.getImageData(0, 0, sourceWidth, sourceHeight);
    trimBounds = findTrimBounds(sourceData.data, sourceWidth, sourceHeight, options);
  } catch {
    trimBounds = {
      x: 0,
      y: 0,
      width: sourceWidth,
      height: sourceHeight,
    };
  }

  const sourcePadding = Math.round(Math.max(trimBounds.width, trimBounds.height) * 0.04);
  const cropX = Math.max(0, trimBounds.x - sourcePadding);
  const cropY = Math.max(0, trimBounds.y - sourcePadding);
  const cropRight = Math.min(sourceWidth, trimBounds.x + trimBounds.width + sourcePadding);
  const cropBottom = Math.min(sourceHeight, trimBounds.y + trimBounds.height + sourcePadding);
  const cropWidth = Math.max(1, cropRight - cropX);
  const cropHeight = Math.max(1, cropBottom - cropY);

  const targetCanvas = createCanvas(options.size, options.size);
  const targetContext = targetCanvas.getContext('2d');
  if (!targetContext) {
    return src;
  }

  targetContext.fillStyle = options.background;
  targetContext.fillRect(0, 0, targetCanvas.width, targetCanvas.height);

  const safePaddingRatio = Math.min(0.2, Math.max(0, options.paddingRatio));
  const innerSize = Math.round(options.size * (1 - safePaddingRatio * 2));
  const scale = Math.min(innerSize / cropWidth, innerSize / cropHeight);
  const drawWidth = Math.round(cropWidth * scale);
  const drawHeight = Math.round(cropHeight * scale);
  const offsetX = Math.round((options.size - drawWidth) / 2);
  const offsetY = Math.round((options.size - drawHeight) / 2);

  targetContext.drawImage(
    sourceCanvas,
    cropX,
    cropY,
    cropWidth,
    cropHeight,
    offsetX,
    offsetY,
    drawWidth,
    drawHeight,
  );

  return targetCanvas.toDataURL(options.outputType, options.quality);
}
