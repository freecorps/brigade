export type LocalizedString = import('../runtime.js').LocalizedString;
export type Page_Test_TitleInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Page_Test_TitleInputs */
/**
* | output |
* | --- |
* | "Test page from Brigade" |
*
* @param {Page_Test_TitleInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const page_test_title: ((inputs?: Page_Test_TitleInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Page_Test_TitleInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
