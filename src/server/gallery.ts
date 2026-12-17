import "server-only";

import type { GalleryItem } from "@/data/gallery";
import { getPrismaClient } from "@/server/prisma";

export type AdminGalleryItem = {
  id: string;
  title: string;
  description: string;
  altText: string;
  imagePath: string;
  displayOrder: number;
  createdAt: Date;
  updatedAt: Date;
};

function toAdminGalleryItem(row: {
  id: string;
  title: string;
  description: string;
  altText: string;
  imagePath: string;
  displayOrder: number;
  createdAt: Date;
  updatedAt: Date;
}): AdminGalleryItem {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    altText: row.altText,
    imagePath: row.imagePath,
    displayOrder: row.displayOrder,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** Admin list: newest additions first within the configured display order. */
export async function listGalleryItems(): Promise<AdminGalleryItem[]> {
  const rows = await getPrismaClient().galleryItem.findMany({
    orderBy: [{ displayOrder: "asc" }, { createdAt: "desc" }],
  });
  return rows.map(toAdminGalleryItem);
}

export async function getGalleryItem(id: string): Promise<AdminGalleryItem | null> {
  const row = await getPrismaClient().galleryItem.findUnique({ where: { id } });
  return row ? toAdminGalleryItem(row) : null;
}

/**
 * Public gallery rows, mapped to the existing card shape. A missing or
 * unavailable gallery table must never break the public page, so it falls
 * back to the bundled static subjects.
 */
export async function listPublicGalleryItems(): Promise<GalleryItem[]> {
  try {
    const rows = await getPrismaClient().galleryItem.findMany({
      orderBy: [{ displayOrder: "asc" }, { createdAt: "desc" }],
    });
    return rows.map((row) => ({
      id: `gallery-${row.id}`,
      title: row.title,
      description: row.description,
      alt: row.altText || row.title,
      image: row.imagePath,
    }));
  } catch {
    return [];
  }
}
