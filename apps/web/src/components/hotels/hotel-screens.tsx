// The two hotel screens behind one door. Every page loads them through this
// file with next/dynamic, so the build makes one chunk that the vendor pages
// and the admin page share.
//
// The build leaves out of that chunk whatever the page around it has already
// loaded. An icon used in these screens and in only one of the two sidebars
// would therefore give two different chunks, each a full copy of the screens.
// So the screens draw BedSingle, whatever bed the sidebars show, and
// hotel-chunk.test.ts watches the rest.
export { default as HotelEditor } from './hotel-editor';
export { default as HotelList } from './hotel-list';
