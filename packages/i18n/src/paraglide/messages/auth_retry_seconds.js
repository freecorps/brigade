/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{ seconds: NonNullable<unknown> }} Auth_Retry_SecondsInputs */



/**
* | output |
* | --- |
* | "Try signing in again in {seconds} s." |
*
* @param {Auth_Retry_SecondsInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export const auth_retry_seconds = /** @type {((inputs: Auth_Retry_SecondsInputs, options?: { locale?: "en" | "pt-BR" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Auth_Retry_SecondsInputs, { locale?: "en" | "pt-BR" }, {}>} */ ((i, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "pt-BR") return /** @type {LocalizedString} */ (`Tente entrar de novo em ${i?.seconds} s.`)
	return /** @type {LocalizedString} */ (`Try signing in again in ${i?.seconds} s.`)
});