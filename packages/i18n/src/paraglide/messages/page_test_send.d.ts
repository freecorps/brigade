export type LocalizedString = import('../runtime.js').LocalizedString;
export type Page_Test_SendInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Page_Test_SendInputs */
/**
* | output |
* | --- |
* | "Send test page" |
*
* @param {Page_Test_SendInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const page_test_send: ((inputs?: Page_Test_SendInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Page_Test_SendInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
