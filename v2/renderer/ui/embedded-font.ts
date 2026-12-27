import geist from '@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?inline';

// 透明窗口不加载外部字体资源，直接注册构建时打包的字节。
const bytes = Uint8Array.from(atob(geist.slice(geist.indexOf(',') + 1)), c => c.charCodeAt(0));
document.fonts.add(new FontFace('Geist', bytes, { weight: '100 900' }));
