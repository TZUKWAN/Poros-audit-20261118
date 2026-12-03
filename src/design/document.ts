import { z } from "zod";

export const maxPages = 24;
export const maxObjects = 60;
export const idSchema = z.string().min(1).max(100).regex(/^[a-zA-Z0-9_-]+$/);
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const frame = {
  id: idSchema,
  x: z.number().min(0).max(4000),
  y: z.number().min(0).max(4000),
  w: z.number().min(24).max(4000),
  h: z.number().min(24).max(4000),
};

export const vectorShapes = ["rect", "ellipse", "arrow"] as const;
const textObject = z.object({
  ...frame,
  kind: z.literal("text"),
  text: z.string().max(1600),
  size: z.number().min(12).max(180),
  color,
  bold: z.boolean(),
  align: z.enum(["left", "center", "right"]),
});
const shapeObject = z.object({
  ...frame,
  kind: z.literal("shape"),
  shape: z.enum(vectorShapes),
  color,
});
const imageObject = z.object({
  ...frame,
  kind: z.literal("image"),
  fileId: idSchema,
  name: z.string().min(1).max(180),
  zoom: z.number().min(1).max(4),
  panX: z.number().min(-1).max(1),
  panY: z.number().min(-1).max(1),
});
export const chartData = z.array(z.object({
  label: z.string().trim().min(1).max(24),
  value: z.number().nonnegative().max(1e12),
})).min(1).max(12);
const chartObject = z.object({
  ...frame,
  kind: z.literal("chart"),
  color,
  data: chartData,
});
export const objectSchema = z.discriminatedUnion("kind", [
  textObject, shapeObject, imageObject, chartObject,
]);
const editableObject = z.discriminatedUnion("kind", [
  textObject.omit({ id: true }),
  shapeObject.omit({ id: true }),
  chartObject.omit({ id: true }),
]);
export const editSchema = z.object({
  updates: z.array(objectSchema).max(maxObjects),
  add: z.array(editableObject).max(maxObjects),
});
export const documentSchema = z.object({
  title: z.string().trim().min(1).max(100),
  width: z.number().int().min(240).max(3840),
  height: z.number().int().min(240).max(3840),
  pages: z.array(z.object({
    id: idSchema,
    objects: z.array(objectSchema).max(maxObjects),
  })).min(1).max(maxPages),
}).superRefine((doc, context) => {
  const ids = new Set<string>();
  for (const page of doc.pages) {
    if (ids.has(page.id)) context.addIssue({ code: "custom", message: "重复页面 ID" });
    ids.add(page.id);
    for (const object of page.objects) {
      if (ids.has(object.id)) context.addIssue({ code: "custom", message: "重复对象 ID" });
      if (object.x + object.w > doc.width + 0.001 || object.y + object.h > doc.height + 0.001)
        context.addIssue({ code: "custom", message: "对象超出画布" });
      ids.add(object.id);
    }
  }
});

export type DesignDocument = z.infer<typeof documentSchema>;
export type DesignPage = DesignDocument["pages"][number];
export type DesignObject = z.infer<typeof objectSchema>;
export type VectorShape = (typeof vectorShapes)[number];

export function blankDesign(id: string): DesignDocument {
  return { title: "未命名设计稿", width: 1280, height: 720, pages: [{ id, objects: [] }] };
}

export function fitFrame<T extends Pick<DesignObject, "x" | "y" | "w" | "h">>(
  object: T, width: number, height: number,
): T {
  const w = Math.max(24, Math.min(width, object.w));
  const h = Math.max(24, Math.min(height, object.h));
  return { ...object, w, h,
    x: Math.max(0, Math.min(width - w, object.x)),
    y: Math.max(0, Math.min(height - h, object.y)),
  };
}

export function cropImage(object: Extract<DesignObject, { kind: "image" }>, width: number, height: number) {
  const scale = Math.max(object.w / width, object.h / height) * object.zoom;
  const w = Math.min(width, object.w / scale);
  const h = Math.min(height, object.h / scale);
  return { x: (width - w) * (1 + object.panX) / 2, y: (height - h) * (1 + object.panY) / 2, w, h };
}
