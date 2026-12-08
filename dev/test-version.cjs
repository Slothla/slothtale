const {current:CURRENT_VERSION}=require('./test-version.json');
function versionOf(text){const title=String(text).match(/<title>(.*?)<\/title>/s);const match=(title?title[1]:String(text)).match(/v(\d+)\.(\d+)\.(\d+)/);if(!match)throw Error('Missing version');return match[0];}
function atLeast(text,minimum){const a=versionOf(text).slice(1).split('.').map(Number),b=versionOf(minimum).slice(1).split('.').map(Number);for(let i=0;i<3;i++){if(a[i]!==b[i])return a[i]>b[i];}return true;}
module.exports={CURRENT_VERSION,versionOf,atLeast};
