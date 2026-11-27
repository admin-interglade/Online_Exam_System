/** Registration fee as shown to visitors. Sourced from the configuration service (OES-26). */
export interface RegistrationFee {
  /** Amount in major units (e.g. 499 for ₹499.00). Always a finite, non-negative number. */
  amount: number;
  /** ISO 4217 currency code, e.g. "INR". */
  currency: string;
}

/** A public exam category (age/grade group). Rules themselves stay on the backend (OES-39). */
export interface ExamCategory {
  id: string;
  name: string;
  /** Who the category applies to, as published by the backend, e.g. "Grades 3–4". */
  appliesTo: string;
}
