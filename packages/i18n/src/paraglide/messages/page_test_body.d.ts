export type LocalizedString = import('../runtime.js').LocalizedString;
export type Page_Test_BodyInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Page_Test_BodyInputs */
/**
* | output |
* | --- |
* | "Your phone received the test page." |
*
* @param {Page_Test_BodyInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const page_test_body: ((inputs?: Page_Test_BodyInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Page_Test_BodyInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
