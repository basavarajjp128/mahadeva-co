import { AdminField } from "@/components/admin/ui";

/** Shared delivery controls for the add and edit product forms. */
export function ProductDeliveryFields({
  defaultCharge = "0.00",
  defaultFreeDelivery = false,
  errors,
}: {
  defaultCharge?: string;
  defaultFreeDelivery?: boolean;
  errors?: {
    deliveryCharge?: string;
    isFreeDelivery?: string;
  };
}) {
  return (
    <fieldset className="admin-delivery-config">
      <legend>Delivery Configuration</legend>
      <p className="admin-field__hint">
        Delivery is charged per kilogram. A charge of ₹0 or the free-delivery switch waives
        delivery for this product.
      </p>
      <div className="admin-form__grid">
        <AdminField
          error={errors?.deliveryCharge}
          hint="Non-negative amount in rupees, up to 2 decimals."
          id="deliveryCharge"
          label="Delivery Charge (₹)"
        >
          <input
            aria-describedby={`deliveryCharge-hint${errors?.deliveryCharge ? " deliveryCharge-error" : ""}`}
            className="admin-input"
            defaultValue={defaultCharge}
            id="deliveryCharge"
            inputMode="decimal"
            max="10000000"
            min="0"
            name="deliveryCharge"
            required
            step="0.01"
            type="number"
          />
        </AdminField>

        <div className="admin-field admin-field--check">
          <label className="admin-switch" htmlFor="isFreeDelivery">
            <input
              aria-describedby="isFreeDelivery-hint"
              defaultChecked={defaultFreeDelivery}
              id="isFreeDelivery"
              name="isFreeDelivery"
              type="checkbox"
            />
            <span aria-hidden="true" className="admin-switch__track">
              <span className="admin-switch__thumb" />
            </span>
            <span className="admin-switch__copy">
              <strong>Free Delivery</strong>
              <span id="isFreeDelivery-hint">
                Waive delivery at checkout. The saved charge is kept for later.
              </span>
            </span>
          </label>
          {errors?.isFreeDelivery ? (
            <p className="admin-field__error" id="isFreeDelivery-error" role="alert">
              {errors.isFreeDelivery}
            </p>
          ) : null}
        </div>
      </div>
    </fieldset>
  );
}
