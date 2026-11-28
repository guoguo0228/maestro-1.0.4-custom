var n=200,h=500,c=7.5,i=24,l=100;function v(e){if(e.length===0)return n;let t=l;for(const a of e){const r=(a.level-1)*12+8,o=a.text.length*c;t=Math.max(t,r+o+i)}return Math.min(Math.max(Math.ceil(t),n),h)}export{v as t};

//# sourceMappingURL=tocWidth-B1IbTHK5.js.map