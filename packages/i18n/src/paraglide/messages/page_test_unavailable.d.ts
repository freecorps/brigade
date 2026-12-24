export type LocalizedString = import('../runtime.js').LocalizedString;
export type Page_Test_UnavailableInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Page_Test_UnavailableInputs */
/**
* | output |
* | --- |
* | "No push route configured. Contact the administrator." |
*
* @param {Page_Test_UnavailableInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const page_test_unavailable: ((inputs?: Page_Test_UnavailableInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Page_Test_UnavailableInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
