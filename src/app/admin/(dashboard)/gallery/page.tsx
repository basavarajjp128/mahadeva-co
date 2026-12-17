import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import {
  createGalleryAction,
  deleteGalleryAction,
  updateGalleryAction,
} from "@/app/admin/(dashboard)/gallery/actions";
import { ConfirmSubmitButton } from "@/components/admin/confirm-submit";
import { AdminAlert, AdminEmpty, AdminField, AdminPageHeader } from "@/components/admin/ui";
import { PRODUCT_IMAGE_ACCEPT, PRODUCT_IMAGE_FORMATS, PRODUCT_IMAGE_SIZE_LABEL } from "@/lib/product-image";
import { canEdit, requireAdmin } from "@/server/admin/auth";
import { formatDateTime } from "@/server/admin/format";
import { listGalleryItems } from "@/server/gallery";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Gallery Management",
};

const savedMessages: Record<string, string> = {
  created: "Gallery image uploaded and published.",
  updated: "Gallery item updated.",
  deleted: "Gallery item deleted.",
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function first(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function GalleryFields({
  idPrefix,
  defaults,
}: {
  idPrefix: string;
  defaults?: { title: string; description: string; altText: string };
}) {
  return (
    <>
      <div className="admin-form__grid">
        <AdminField id={`${idPrefix}-title`} label="Title">
          <input
            className="admin-input"
            defaultValue={defaults?.title ?? ""}
            id={`${idPrefix}-title`}
            maxLength={120}
            name="title"
            required
            type="text"
          />
        </AdminField>
        <AdminField
          hint="Leave blank to use the title as the image alt text."
          id={`${idPrefix}-altText`}
          label="Image alt text (optional)"
        >
          <input
            className="admin-input"
            defaultValue={defaults?.altText ?? ""}
            id={`${idPrefix}-altText`}
            maxLength={160}
            name="altText"
            type="text"
          />
        </AdminField>
      </div>
      <AdminField id={`${idPrefix}-description`} label="Description">
        <textarea
          className="admin-textarea"
          defaultValue={defaults?.description ?? ""}
          id={`${idPrefix}-description`}
          maxLength={600}
          name="description"
          required
          rows={3}
        />
      </AdminField>
    </>
  );
}

export default async function AdminGalleryPage({ searchParams }: { searchParams: SearchParams }) {
  const admin = await requireAdmin();
  const writable = canEdit(admin.role);
  const params = await searchParams;
  const error = first(params.error);
  const saved = first(params.saved);
  const items = await listGalleryItems();

  return (
    <>
      <AdminPageHeader
        actions={
          <Link className="admin-btn admin-btn--secondary" href="/gallery/" target="_blank">
            View gallery ↗
          </Link>
        }
        description="Upload gallery photos and manage the titles and descriptions shown on the public gallery page."
        eyebrow="Content"
        title="Gallery Management"
      />

      {error ? <AdminAlert variant="error">{error}</AdminAlert> : null}
      {saved && savedMessages[saved] ? (
        <AdminAlert variant="success">{savedMessages[saved]}</AdminAlert>
      ) : null}

      {writable ? (
        <section className="admin-card">
          <div className="admin-card__head">
            <h2>Upload a gallery image</h2>
            <span className="admin-card__hint">
              {PRODUCT_IMAGE_FORMATS} · {PRODUCT_IMAGE_SIZE_LABEL} max
            </span>
          </div>
          <form action={createGalleryAction} className="admin-form">
            <GalleryFields idPrefix="new-gallery" />
            <AdminField
              hint={`${PRODUCT_IMAGE_FORMATS}, ${PRODUCT_IMAGE_SIZE_LABEL} maximum.`}
              id="new-gallery-image"
              label="Image"
            >
              <input
                accept={PRODUCT_IMAGE_ACCEPT}
                className="admin-input admin-input--file"
                id="new-gallery-image"
                name="image"
                required
                type="file"
              />
            </AdminField>
            <div className="admin-form__actions">
              <button className="admin-btn admin-btn--primary" type="submit">
                Upload to gallery
              </button>
            </div>
          </form>
        </section>
      ) : null}

      <section className="admin-card">
        <div className="admin-card__head">
          <h2>Gallery items</h2>
          <span className="admin-card__hint">
            {items.length} uploaded {items.length === 1 ? "item" : "items"}
          </span>
        </div>

        {items.length === 0 ? (
          <AdminEmpty
            description="Uploaded images appear here and on the public gallery page alongside the existing subjects."
            title="No uploaded gallery items yet"
          />
        ) : (
          <div className="admin-gallery-list">
            {items.map((item) => (
              <article className="admin-gallery-card" key={item.id}>
                <figure className="admin-gallery-card__preview">
                  <Image
                    alt={item.altText || item.title}
                    height={240}
                    src={item.imagePath}
                    unoptimized
                    width={320}
                  />
                  <figcaption>Uploaded {formatDateTime(item.createdAt)}</figcaption>
                </figure>

                {writable ? (
                  <div className="admin-gallery-card__body">
                    <form
                      action={updateGalleryAction.bind(null, item.id)}
                      className="admin-form"
                    >
                      <GalleryFields
                        defaults={{
                          title: item.title,
                          description: item.description,
                          altText: item.altText,
                        }}
                        idPrefix={`gallery-${item.id}`}
                      />
                      <AdminField
                        hint={`Optional replacement image (${PRODUCT_IMAGE_FORMATS}, ${PRODUCT_IMAGE_SIZE_LABEL} max).`}
                        id={`gallery-${item.id}-image`}
                        label="Replace image"
                      >
                        <input
                          accept={PRODUCT_IMAGE_ACCEPT}
                          className="admin-input admin-input--file"
                          id={`gallery-${item.id}-image`}
                          name="image"
                          type="file"
                        />
                      </AdminField>
                      <div className="admin-form__actions">
                        <button className="admin-btn admin-btn--primary" type="submit">
                          Save changes
                        </button>
                      </div>
                    </form>
                    <form action={deleteGalleryAction.bind(null, item.id)}>
                      <ConfirmSubmitButton
                        message={`Delete “${item.title}” from the gallery permanently?`}
                      >
                        Delete image
                      </ConfirmSubmitButton>
                    </form>
                  </div>
                ) : (
                  <div className="admin-gallery-card__body">
                    <p className="admin-list__title">{item.title}</p>
                    <p className="admin-muted">{item.description}</p>
                    <p className="admin-table__sub">Alt text: {item.altText}</p>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
