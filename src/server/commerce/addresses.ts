import "server-only";

import { getPrismaClient } from "@/server/prisma";
import { CommerceError } from "@/server/commerce/cart";
import { addressSchema } from "@/server/commerce/validation";

export type AddressView = {
  id: string;
  fullName: string;
  phone: string;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  isDefault: boolean;
};

type AddressRow = {
  id: string;
  fullName: string;
  phone: string;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  isDefault: boolean;
};

const addressSelect = {
  id: true,
  fullName: true,
  phone: true,
  line1: true,
  line2: true,
  city: true,
  state: true,
  postalCode: true,
  country: true,
  isDefault: true,
} as const;

function toView(row: AddressRow): AddressView {
  return { ...row };
}

/** Saved addresses for one customer, default first. Ownership is enforced by the query. */
export async function listAddresses(customerId: string): Promise<AddressView[]> {
  const rows = await getPrismaClient().address.findMany({
    where: { customerId },
    orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
    select: addressSelect,
  });
  return rows.map(toView);
}

export async function getAddress(
  customerId: string,
  addressId: string,
): Promise<AddressView | null> {
  const row = await getPrismaClient().address.findFirst({
    where: { id: addressId, customerId },
    select: addressSelect,
  });
  return row ? toView(row) : null;
}

export type AddressInput = ReturnType<typeof addressSchema.parse>;

export async function createAddress(
  customerId: string,
  rawInput: unknown,
): Promise<AddressView> {
  const input = addressSchema.parse(rawInput);
  const prisma = getPrismaClient();

  return prisma.$transaction(async (tx) => {
    const count = await tx.address.count({ where: { customerId } });
    const makeDefault = input.isDefault || count === 0;
    if (makeDefault) {
      await tx.address.updateMany({ where: { customerId }, data: { isDefault: false } });
    }
    const row = await tx.address.create({
      data: {
        customerId,
        fullName: input.fullName,
        phone: input.phone,
        line1: input.line1,
        line2: input.line2?.trim() ? input.line2 : null,
        city: input.city,
        state: input.state,
        postalCode: input.postalCode,
        country: input.country,
        isDefault: makeDefault,
      },
      select: addressSelect,
    });
    return toView(row);
  });
}

export async function updateAddress(
  customerId: string,
  addressId: string,
  rawInput: unknown,
): Promise<AddressView> {
  const input = addressSchema.parse(rawInput);
  const prisma = getPrismaClient();

  return prisma.$transaction(async (tx) => {
    const existing = await tx.address.findFirst({
      where: { id: addressId, customerId },
      select: { id: true },
    });
    if (!existing) throw new CommerceError(404, "That address no longer exists.", "address_missing");

    if (input.isDefault) {
      await tx.address.updateMany({ where: { customerId }, data: { isDefault: false } });
    }
    const row = await tx.address.update({
      where: { id: addressId },
      data: {
        fullName: input.fullName,
        phone: input.phone,
        line1: input.line1,
        line2: input.line2?.trim() ? input.line2 : null,
        city: input.city,
        state: input.state,
        postalCode: input.postalCode,
        country: input.country,
        ...(input.isDefault ? { isDefault: true } : {}),
      },
      select: addressSelect,
    });
    return toView(row);
  });
}

export async function deleteAddress(customerId: string, addressId: string): Promise<void> {
  const prisma = getPrismaClient();
  await prisma.$transaction(async (tx) => {
    const existing = await tx.address.findFirst({
      where: { id: addressId, customerId },
      select: { id: true, isDefault: true },
    });
    if (!existing) throw new CommerceError(404, "That address no longer exists.", "address_missing");
    await tx.address.delete({ where: { id: addressId } });
    if (existing.isDefault) {
      const next = await tx.address.findFirst({
        where: { customerId },
        orderBy: { createdAt: "desc" },
        select: { id: true },
      });
      if (next) await tx.address.update({ where: { id: next.id }, data: { isDefault: true } });
    }
  });
}

export async function setDefaultAddress(
  customerId: string,
  addressId: string,
): Promise<void> {
  const prisma = getPrismaClient();
  await prisma.$transaction(async (tx) => {
    const existing = await tx.address.findFirst({
      where: { id: addressId, customerId },
      select: { id: true },
    });
    if (!existing) throw new CommerceError(404, "That address no longer exists.", "address_missing");
    await tx.address.updateMany({ where: { customerId }, data: { isDefault: false } });
    await tx.address.update({ where: { id: addressId }, data: { isDefault: true } });
  });
}
