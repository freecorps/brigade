export type LocalizedString = import('../runtime.js').LocalizedString;
export type Page_Test_FailedInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Page_Test_FailedInputs */
/**
* | output |
* | --- |
* | "Test failed. Try again." |
*
* @param {Page_Test_FailedInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const page_test_failed: ((inputs?: Page_Test_FailedInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Page_Test_FailedInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
