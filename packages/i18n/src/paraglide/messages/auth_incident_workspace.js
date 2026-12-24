/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{ number: NonNullable<unknown> }} Auth_Incident_WorkspaceInputs */



/**
* | output |
* | --- |
* | "Choose a workspace for INC-{number}" |
*
* @param {Auth_Incident_WorkspaceInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export const auth_incident_workspace = /** @type {((inputs: Auth_Incident_WorkspaceInputs, options?: { locale?: "en" | "pt-BR" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Auth_Incident_WorkspaceInputs, { locale?: "en" | "pt-BR" }, {}>} */ ((i, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "pt-BR") return /** @type {LocalizedString} */ (`Escolha o espaço de trabalho do INC-${i?.number}`)
	return /** @type {LocalizedString} */ (`Choose a workspace for INC-${i?.number}`)
});