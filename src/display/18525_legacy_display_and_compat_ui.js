function photoTagAppearanceV027(text){
 const tags=safe(text).trim().split(/[,，]/).map(s=>s.trim()).filter(Boolean);
 return tags.length>=2&&tags.every(tag=>/^[\w ('-]{1,64}\)?$/i.test(tag))
  &&(tags.some(tag=>/[a-z\d]_[a-z\d]/i.test(tag))||tags.length>=4&&tags.every(tag=>tag.split(/\s+/).length<=3));
}


const FEATURES_V028=Object.freeze({"A": true, "B": true, "C": true, "D": true, "E": true, "F": true, "G": true, "H": true, "I": true});

