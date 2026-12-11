/* Settings are normalized before the startup write to IndexedDB. */
const webNormalizeSettingsBeforeV030=normalizeSettings;
normalizeSettings=function(input={},legacy=false){
 const settings=webNormalizeSettingsBeforeV030(input,legacy);
 if(settings.webSearchEnabledUserSetV030!==true)settings.webSearchEnabled=true;
 return settings;
};
function bindWebEnabledChoiceV030(){
 $('webSearchEnabled')?.addEventListener('change',event=>{
  state.settings.webSearchEnabledUserSetV030=true;
  state.settings.webSearchEnabled=event.target.checked;
 },true);
}
