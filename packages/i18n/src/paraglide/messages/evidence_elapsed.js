/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{ seconds: NonNullable<unknown> }} Evidence_ElapsedInputs */



/**
* | output |
* | --- |
* | "{seconds} s until acknowledgment" |
*
* @param {Evidence_ElapsedInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export const evidence_elapsed = /** @type {((inputs: Evidence_ElapsedInputs, options?: { locale?: "en" | "pt-BR" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Evidence_ElapsedInputs, { locale?: "en" | "pt-BR" }, {}>} */ ((i, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "pt-BR") return /** @type {LocalizedString} */ (`${i?.seconds} s até o reconhecimento`)
	return /** @type {LocalizedString} */ (`${i?.seconds} s until acknowledgment`)
});