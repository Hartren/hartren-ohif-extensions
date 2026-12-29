import {
  readSrGeometry,
  SR_GEOMETRY_MAX_POINTS,
  type SrGeometry,
  type SrGraphicType2D,
  type SrGraphicType3D,
} from '@hartren/reporting-ui';

type Vec3 = [number, number, number];
type Any = Record<string, any>;

/** Where an image's pixels sit in patient space. `origin` is the centre of the first pixel. */
interface ImagePlane {
  origin: Vec3;
  /** Direction of increasing column index. */
  columnDir: Vec3;
  /** Direction of increasing row index. */
  rowDir: Vec3;
  columnStep: number;
  rowStep: number;
  columns: number;
  rows: number;
  /** The viewer's own conversion, when available. */
  convert?: (p: Vec3) => number[];
}

type ToolShape = 'point' | 'line' | 'segments' | 'ellipse' | 'circle' | 'rectangle' | 'contour';

const TOOL_SHAPES: Readonly<Record<string, ToolShape>> = {
  Probe: 'point',
  Length: 'line',
  UltrasoundDirectional: 'line',
  ArrowAnnotate: 'line',
  Angle: 'line',
  Bidirectional: 'segments',
  SegmentBidirectional: 'segments',
  CobbAngle: 'segments',
  EllipticalROI: 'ellipse',
  CircleROI: 'circle',
  RectangleROI: 'rectangle',
  PlanarFreehandROI: 'contour',
  SplineROI: 'contour',
  LivewireContour: 'contour',
};

/** Farthest a point may lie off the image plane and still count as on that image, in mm. */
const PLANE_TOLERANCE_MM = 0.5;
/** Rounding slack for points on the image border, in pixels. */
const EDGE_TOLERANCE_PX = 0.01;

const UID = /^(0|[1-9]\d*)(\.(0|[1-9]\d*))*$/;
export const dicomUid = (v: unknown): string | undefined => {
  const s = typeof v === 'string' ? v.trim() : '';
  return s.length > 0 && s.length <= 64 && UID.test(s) ? s : undefined;
};

const nums = (v: unknown): number[] =>
  Array.isArray(v) || (ArrayBuffer.isView(v) && !(v instanceof DataView)) ? Array.from(v as ArrayLike<unknown>, Number) : [];

function vec3(v: unknown): Vec3 | undefined {
  const o = v as Any;
  const p = o && typeof o === 'object' && 'x' in o ? [o.x, o.y, o.z].map(Number) : nums(v);
  return p.length === 3 && p.every(Number.isFinite) ? [p[0], p[1], p[2]] : undefined;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: Vec3) => Math.sqrt(dot(a, a));
const dist = (a: Vec3, b: Vec3) => len(sub(a, b));
const along = (a: Vec3, dir: Vec3, s: number): Vec3 => [a[0] + dir[0] * s, a[1] + dir[1] * s, a[2] + dir[2] * s];
const unit = (a: Vec3): Vec3 | undefined => {
  const l = len(a);
  return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : undefined;
};
const round = (n: number) => Math.round(n * 100) / 100 + 0;

function makePlane(origin: unknown, columnDir: unknown, rowDir: unknown, columnStep: unknown, rowStep: unknown, columns: unknown, rows: unknown): ImagePlane | undefined {
  const o = vec3(origin), c = vec3(columnDir), r = vec3(rowDir);
  const cs = Number(columnStep), rs = Number(rowStep), nc = Number(columns), nr = Number(rows);
  if (!o || !c || !r || !(cs > 0) || !(rs > 0) || !(nc > 0) || !(nr > 0)) return undefined;
  return { origin: o, columnDir: c, rowDir: r, columnStep: cs, rowStep: rs, columns: nc, rows: nr };
}

/**
 * The plane the viewer itself uses for this image, so exported pixels land where they were drawn.
 * Falls back to the instance's own DICOM attributes when the viewer's metadata is unavailable.
 */
function planeOf(imageId: unknown, instance: Any): ImagePlane | undefined {
  const g = globalThis as Any;
  const metaData = (g.cornerstone ?? g.cornerstone3D)?.metaData;
  if (typeof imageId === 'string' && metaData?.get) {
    try {
      const m = metaData.get('imagePlaneModule', imageId);
      const convert = (g.cornerstone ?? g.cornerstone3D)?.utilities?.worldToImageCoords;
      const plane = m && makePlane(m.imagePositionPatient, m.rowCosines, m.columnCosines, m.rowPixelSpacing || 1, m.columnPixelSpacing || 1,
        m.columns ?? instance.Columns, m.rows ?? instance.Rows);
      if (plane) {
        return typeof convert === 'function' ? { ...plane, convert: p => nums(convert(imageId, p)) } : plane;
      }
    } catch {
      // Use the instance attributes below.
    }
  }
  const iop = nums(instance.ImageOrientationPatient);
  const spacing = nums(instance.PixelSpacing);
  if (iop.length !== 6 || spacing.length !== 2) return undefined;
  return makePlane(instance.ImagePositionPatient, iop.slice(0, 3), iop.slice(3, 6), spacing[1], spacing[0], instance.Columns, instance.Rows);
}

function worldPoints(raw: unknown): Vec3[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const points = raw.map(vec3);
  return points.every(Boolean) ? (points as Vec3[]) : undefined;
}

/** DICOM orders an ellipse's major axis first. */
function majorFirst(p: Vec3[]): Vec3[] {
  return dist(p[0], p[1]) >= dist(p[2], p[3]) ? p : [p[2], p[3], p[0], p[1]];
}

function contourClosed(measurement: Any): boolean {
  const closed = (globalThis as Any).cornerstoneTools?.annotation?.state?.getAnnotation?.(measurement.uid)?.data?.contour?.closed;
  if (typeof closed === 'boolean') return closed;
  const stats = measurement.data && typeof measurement.data === 'object' ? Object.values(measurement.data as Any) : [];
  return stats.some(s => typeof s?.area === 'number' && s.area > 0);
}

function thin(points: Vec3[]): Vec3[] {
  const max = SR_GEOMETRY_MAX_POINTS - 1;
  if (points.length <= max) return points;
  return Array.from({ length: max }, (_, i) => points[Math.round((i * (points.length - 1)) / (max - 1))]);
}

const same = (a: number[], b: number[]) => a.every((v, i) => v === b[i]);
function close<T extends number[]>(points: T[]): T[] {
  return same(points[0], points[points.length - 1]) ? points : [...points, points[0]];
}

interface Shape<T> {
  graphicType: T;
  points: Vec3[];
  closed?: boolean;
  segments?: 2;
}

function shape2d(kind: ToolShape, p: Vec3[], measurement: Any): Shape<SrGraphicType2D> | undefined {
  switch (kind) {
    case 'point': return p.length === 1 ? { graphicType: 'POINT', points: p } : undefined;
    case 'line': return p.length >= 2 ? { graphicType: 'POLYLINE', points: p } : undefined;
    case 'segments': return p.length === 4 ? { graphicType: 'POLYLINE', points: p, segments: 2 } : undefined;
    case 'ellipse': return p.length === 4 ? { graphicType: 'ELLIPSE', points: majorFirst(p) } : undefined;
    case 'circle': return p.length === 2 && dist(p[0], p[1]) > 0 ? { graphicType: 'CIRCLE', points: p } : undefined;
    case 'rectangle': return p.length === 4 ? { graphicType: 'POLYLINE', points: [p[0], p[1], p[3], p[2]], closed: true } : undefined;
    case 'contour': return p.length >= 2 ? { graphicType: 'POLYLINE', points: thin(p), closed: contourClosed(measurement) } : undefined;
  }
}

function shape3d(kind: ToolShape, p: Vec3[], measurement: Any): Shape<SrGraphicType3D> | undefined {
  switch (kind) {
    case 'circle': {
      // There is no 3D CIRCLE; an ELLIPSE with equal axes in the drawing plane describes it.
      const normal = vec3(measurement.metadata?.viewPlaneNormal);
      const n = normal && unit(normal);
      if (p.length !== 2 || !n) return undefined;
      const r = dist(p[0], p[1]);
      const a = unit(along(sub(p[1], p[0]), n, -dot(sub(p[1], p[0]), n)));
      if (!a || r === 0) return undefined;
      const b = cross(n, a);
      return { graphicType: 'ELLIPSE', points: [along(p[0], a, -r), along(p[0], a, r), along(p[0], b, -r), along(p[0], b, r)] };
    }
    case 'rectangle':
    case 'contour': {
      const s = shape2d(kind, p, measurement);
      if (!s) return undefined;
      return { ...s, graphicType: s.closed && s.points.length >= 3 ? 'POLYGON' : 'POLYLINE', closed: s.closed && s.points.length >= 3 };
    }
    default: {
      const s = shape2d(kind, p, measurement);
      return s && s.graphicType !== 'CIRCLE' ? { ...s, graphicType: s.graphicType } : undefined;
    }
  }
}

/** DICOM SCOORD pixels: (0, 0) is the top-left corner of the first pixel. Undefined when off the plane or outside the image. */
function toPixels(plane: ImagePlane, points: Vec3[]): number[][] | undefined {
  const normal = unit(cross(plane.columnDir, plane.rowDir));
  if (!normal) return undefined;
  const clamp = (v: number, max: number) =>
    v < -EDGE_TOLERANCE_PX || v > max + EDGE_TOLERANCE_PX ? NaN : Math.min(max, Math.max(0, round(v)));
  const out: number[][] = [];
  for (const p of points) {
    const d = sub(p, plane.origin);
    if (Math.abs(dot(d, normal)) > PLANE_TOLERANCE_MM) return undefined;
    const [px, py] = plane.convert
      ? plane.convert(p)
      : [dot(d, plane.columnDir) / plane.columnStep + 0.5, dot(d, plane.rowDir) / plane.rowStep + 0.5];
    const x = clamp(px, plane.columns);
    const y = clamp(py, plane.rows);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
    out.push([x, y]);
  }
  return out;
}

/** The 1-based frame of a measurement, from the measurement or its metadata; null when it has none. */
export function frameOf(measurement: Any): number | null {
  const n = Number(measurement?.frameNumber ?? measurement?.metadata?.frameNumber);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Geometry of a viewer measurement for DICOM SR export: 2D pixels when it lies on its source image,
 * otherwise 3D patient coordinates when its Frame of Reference is known, otherwise the image reference alone.
 * `image` is the measurement's own instance; `series` is any instance of its series.
 */
export function viewerSrGeometry(measurement: Any, image: Any | undefined, series: Any | undefined): SrGeometry | undefined {
  const source = image ?? series ?? {};
  const sopClassUid = image ? dicomUid(image.SOPClassUID) : undefined;
  // Cornerstone uses the image id as a stand-in frame for images without one; only a real UID counts.
  const frameOfReferenceUid = dicomUid(source.FrameOfReferenceUID) ?? dicomUid(measurement.FrameOfReferenceUID);
  const frame = frameOf(measurement);
  const frameNumber = image && Number(image.NumberOfFrames) > 1 && frame !== null ? frame : undefined;
  const offImage = !measurement.SOPInstanceUID ? true : undefined;
  const refs = { sopClassUid, frameOfReferenceUid, frameNumber, offImage };

  const kind = TOOL_SHAPES[measurement.toolName] as ToolShape | undefined;
  const points = worldPoints(measurement.points);

  if (kind && points) {
    const plane = image && sopClassUid ? planeOf(measurement.referencedImageId ?? measurement.metadata?.referencedImageId, image) : undefined;
    const flat = plane && shape2d(kind, points, measurement);
    const pixels = plane && flat ? toPixels(plane, flat.points) : undefined;
    if (flat && pixels) {
      const g = readSrGeometry({ kind: 'image', graphicType: flat.graphicType, points: flat.closed ? close(pixels) : pixels, segments: flat.segments, ...refs });
      if (g) return g;
    }
    const solid = frameOfReferenceUid ? shape3d(kind, points, measurement) : undefined;
    if (solid) {
      const rounded = solid.points.map(p => p.map(round));
      const g = readSrGeometry({ kind: 'patient', graphicType: solid.graphicType, points: solid.closed ? close(rounded) : rounded, segments: solid.segments, ...refs });
      if (g) return g;
    }
  }
  return sopClassUid || frameOfReferenceUid ? readSrGeometry({ kind: 'reference', ...refs }) : undefined;
}
