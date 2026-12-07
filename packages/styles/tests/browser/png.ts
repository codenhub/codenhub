import { inflateSync } from "node:zlib";

/** Decoded pixels, four bytes a pixel in RGBA order, row by row. */
export interface Pixels {
  data: Uint8Array;
  height: number;
  width: number;
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/* Bytes a pixel by colour type, for the 8-bit depth screenshots use. */
const CHANNELS: Record<number, number> = { 2: 3, 6: 4 };

const paeth = (left: number, up: number, upLeft: number) => {
  const estimate = left + up - upLeft;
  const toLeft = Math.abs(estimate - left);
  const toUp = Math.abs(estimate - up);
  const toUpLeft = Math.abs(estimate - upLeft);

  if (toLeft <= toUp && toLeft <= toUpLeft) {
    return left;
  }

  return toUp <= toUpLeft ? up : upLeft;
};

/* Decodes a screenshot in Node rather than in the page. Decoding it in the
   page sent each one back across the protocol as base64 and through
   `createImageBitmap`: in WebKit that took as long as the screenshot itself,
   about 90 ms a control in the focus test. Playwright writes 8-bit RGB or
   RGBA without interlacing; anything else is refused rather than misread. */
export const decodePng = (png: Buffer): Pixels => {
  if (!png.subarray(0, 8).equals(SIGNATURE)) {
    throw new Error("Not a PNG");
  }

  let width = 0;
  let height = 0;
  let channels = 0;
  const compressed: Buffer[] = [];

  for (let offset = 8; offset < png.length;) {
    const length = png.readUInt32BE(offset);
    const type = png.toString("latin1", offset + 4, offset + 8);
    const body = png.subarray(offset + 8, offset + 8 + length);

    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const [depth, colorType, , , interlace] = body.subarray(8, 13);

      channels = CHANNELS[colorType!] ?? 0;
      if (depth !== 8 || channels === 0 || interlace !== 0) {
        throw new Error(`Unsupported PNG: depth ${depth}, colour type ${colorType}, interlace ${interlace}`);
      }
    } else if (type === "IDAT") {
      compressed.push(body);
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }

  const raw = inflateSync(Buffer.concat(compressed));
  const stride = width * channels;
  const rows = new Uint8Array(stride * height);

  for (let row = 0; row < height; row += 1) {
    const filter = raw[row * (stride + 1)]!;
    const source = row * (stride + 1) + 1;
    const target = row * stride;

    for (let index = 0; index < stride; index += 1) {
      const value = raw[source + index]!;
      const left = index >= channels ? rows[target + index - channels]! : 0;
      const up = row > 0 ? rows[target - stride + index]! : 0;
      const upLeft = row > 0 && index >= channels ? rows[target - stride + index - channels]! : 0;
      const predicted = [0, left, up, (left + up) >> 1, paeth(left, up, upLeft)][filter];

      if (predicted === undefined) {
        throw new Error(`Unsupported PNG filter ${filter}`);
      }
      rows[target + index] = (value + predicted) & 0xff;
    }
  }

  if (channels === 4) {
    return { data: rows, height, width };
  }

  const data = new Uint8Array(width * height * 4);
  for (let pixel = 0; pixel < width * height; pixel += 1) {
    data.set(rows.subarray(pixel * 3, pixel * 3 + 3), pixel * 4);
    data[pixel * 4 + 3] = 255;
  }

  return { data, height, width };
};
