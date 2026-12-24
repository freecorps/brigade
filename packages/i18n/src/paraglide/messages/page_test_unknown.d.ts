export type LocalizedString = import('../runtime.js').LocalizedString;
export type Page_Test_UnknownInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Page_Test_UnknownInputs */
/**
* | output |
* | --- |
* | "Delivery unknown. Try again." |
*
* @param {Page_Test_UnknownInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const page_test_unknown: ((inputs?: Page_Test_UnknownInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Page_Test_UnknownInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
