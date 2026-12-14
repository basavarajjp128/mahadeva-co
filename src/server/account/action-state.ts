export type AccountFormState = {
  ok?: boolean;
  error?: string;
  message?: string;
  fieldErrors?: Record<string, string>;
};

export const initialAccountState: AccountFormState = {};
