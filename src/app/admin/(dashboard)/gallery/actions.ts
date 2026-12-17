"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireEditor } from "@/server/admin/auth";
import { deleteManagedGalleryImage, saveGalleryImage } from "@/server/admin/uploads";
import { fieldErrors, galleryItemSchema, stringValue } from "@/server/admin/validation";
import { getPrismaClient } from "@/server/prisma";

const galleryPath = "/admin/gallery/";

function firstError(errors: Record<string, string>): string {
  return Object.values(errors)[0] ?? "Check the form and try again.";
}

function fail(message: string): never {
  redirect(`${galleryPath}?error=${encodeURIComponent(message)}`);
}

function readUpload(formData: FormData): File | null {
  const value = formData.get("image");
  return typeof value === "object" && value !== null && "size" in value && value.size > 0
    ? (value as File)
    : null;
}

function readGalleryFields(formData: FormData) {
  return {
    title: stringValue(formData.get("title")),
    description: stringValue(formData.get("description")),
    altText: stringValue(formData.get("altText")),
  };
}

function revalidateGallery(): void {
  revalidatePath("/admin/gallery");
  revalidatePath("/admin/");
  revalidatePath("/gallery/");
  revalidatePath("/gallery");
}

export async function createGalleryAction(formData: FormData): Promise<void> {
  await requireEditor();

  const parsed = galleryItemSchema.safeParse(readGalleryFields(formData));
  if (!parsed.success) fail(firstError(fieldErrors(parsed.error)));

  const upload = readUpload(formData);
  if (!upload) fail("Choose an image to upload.");

  const saved = await saveGalleryImage(upload);
  if (!saved.ok) fail(saved.error);

  try {
    const prisma = getPrismaClient();
    const aggregate = await prisma.galleryItem.aggregate({ _max: { displayOrder: true } });
    await prisma.galleryItem.create({
      data: {
        title: parsed.data.title,
        description: parsed.data.description,
        altText: parsed.data.altText || parsed.data.title,
        imagePath: saved.image.path,
        displayOrder: (aggregate._max.displayOrder ?? 0) + 1,
      },
    });
  } catch {
    await deleteManagedGalleryImage(saved.image.path);
    fail("Could not save the gallery image. Try again.");
  }

  revalidateGallery();
  redirect(`${galleryPath}?saved=created`);
}

export async function updateGalleryAction(itemId: string, formData: FormData): Promise<void> {
  await requireEditor();

  const parsedId = z.string().uuid().safeParse(itemId);
  if (!parsedId.success) fail("Unknown gallery item.");

  const parsed = galleryItemSchema.safeParse(readGalleryFields(formData));
  if (!parsed.success) fail(firstError(fieldErrors(parsed.error)));

  const prisma = getPrismaClient();
  const existing = await prisma.galleryItem.findUnique({ where: { id: parsedId.data } });
  if (!existing) fail("That gallery item no longer exists.");

  let imagePath = existing.imagePath;
  let uploadedPath: string | null = null;
  const upload = readUpload(formData);
  if (upload) {
    const saved = await saveGalleryImage(upload);
    if (!saved.ok) fail(saved.error);
    imagePath = saved.image.path;
    uploadedPath = saved.image.path;
  }

  try {
    await prisma.galleryItem.update({
      where: { id: existing.id },
      data: {
        title: parsed.data.title,
        description: parsed.data.description,
        altText: parsed.data.altText || parsed.data.title,
        imagePath,
      },
    });
  } catch {
    await deleteManagedGalleryImage(uploadedPath);
    fail("Could not save the gallery image. Try again.");
  }

  if (uploadedPath && existing.imagePath !== uploadedPath) {
    await deleteManagedGalleryImage(existing.imagePath);
  }

  revalidateGallery();
  redirect(`${galleryPath}?saved=updated`);
}

export async function deleteGalleryAction(itemId: string): Promise<void> {
  await requireEditor();

  const parsedId = z.string().uuid().safeParse(itemId);
  if (!parsedId.success) fail("Unknown gallery item.");

  const prisma = getPrismaClient();
  const existing = await prisma.galleryItem.findUnique({ where: { id: parsedId.data } });
  if (!existing) fail("That gallery item no longer exists.");

  try {
    await prisma.galleryItem.delete({ where: { id: existing.id } });
  } catch {
    fail("Could not delete the gallery item. Try again.");
  }

  await deleteManagedGalleryImage(existing.imagePath);
  revalidateGallery();
  redirect(`${galleryPath}?saved=deleted`);
}
