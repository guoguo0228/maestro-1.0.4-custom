import{a as z}from"./rolldown-runtime-Dwys_PaA.js";import{i as F,n as O}from"./vendor-react-BgYChrJX.js";import{n as G,t as X}from"./scrollToOffset-B9EAk8Vp.js";import{t as V}from"./lazyShikiObserver-7Cae6mFa.js";import{Vt as B,ut as q}from"./main-D8l8bYyQ.js";var f=z(F());function $(t,r=80){if(!t)return[];if(r<=0)throw new Error("linesPerPage must be a positive integer");const s=[0];for(let o=0;o<t.length;o++)t.charCodeAt(o)===10&&s.push(o+1);const n=s.length,c=[];for(let o=0;o<n;o+=r){const h=Math.min(o+r,n),d=[];for(let l=o;l<h;l++){const m=s[l],S=l+1<s.length?s[l+1]-1:t.length;d.push(t.slice(m,S))}const g=s[o],p=h<s.length?s[h]:t.length;c.push({id:c.length,startLine:o,endLine:h,lines:d,sourceStart:g,sourceEnd:p})}return c}function D(t,r){if(t.length===0)return 0;let s=0,n=t.length-1;for(;s<=n;){const c=s+n>>>1,o=t[c];if(r<o.sourceStart)n=c-1;else if(r>=o.sourceEnd)s=c+1;else return c}return s>=t.length?t.length-1:n<0?0:s}function Y(t){return V({theme:t.theme,componentName:"textFast/codeHighlighter"})}function b(t,r,s){const n=D(t,r),c=t[n]?.sourceStart??0;return{sourceOffset:r,length:s,blockIndex:n,offsetWithinBlock:Math.max(0,r-c)}}function U(t,r,s,n={}){if(!r)return[];if(n.regex){const{regex:g}=q(r,{regex:!0,caseSensitive:n.caseSensitive});if(!g)return[];const p=[];let l;for(;(l=g.exec(t))!==null;){if(l[0].length===0){g.lastIndex++;continue}p.push(b(s,l.index,l[0].length))}return p}const c=n.caseSensitive?r:r.toLowerCase(),o=n.caseSensitive?t:t.toLowerCase(),h=[];let d=0;for(;d<=o.length;){const g=o.indexOf(c,d);if(g===-1)break;h.push(b(s,g,r.length)),d=g+Math.max(1,c.length)}return h}var P="text-fast-page",A="text-fast-gutter",v="text-fast-content";var I=1.6;function W(t,r=1,s=13){const n=t.colors;return`
		.${P} {
			display: grid;
			grid-template-columns: auto 1fr;
			font-family: inherit;
			font-size: ${Math.round(s*r*10)/10}px;
			line-height: ${I};
			color: ${n.textMain};
		}
		.${A} {
			user-select: none;
			padding: 0 12px 0 16px;
			text-align: right;
			color: ${n.textDim};
			opacity: 0.7;
			border-right: 1px solid ${n.border};
			background-color: ${n.bgActivity};
			white-space: pre;
		}
		.${v} {
			padding: 0 16px;
			white-space: pre;
			overflow-x: auto;
		}
		.${v} pre {
			margin: 0;
			padding: 0;
			background: transparent;
			color: inherit;
			font-family: inherit;
			font-size: inherit;
			line-height: inherit;
		}
		.${v} pre code {
			background: transparent;
			padding: 0;
			font-family: inherit;
			font-size: inherit;
		}
	`}var u=O(),J=65536;function K(t,r){return Math.ceil(80*r*t*I)}var Q=1;function Z(t){return t!=="text"&&t!=="markdown"}function ee(t){return t.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;")}var oe=(0,f.forwardRef)(function({content:r,language:s,theme:n,containerRef:c,filePath:o,fontScale:h=1,baseFontPx:d=13},g){const p=Z(s),l=(0,f.useRef)(null),[m,S]=(0,f.useState)([]),T=K(h,d),w=(0,f.useRef)(T);w.current=T;const E=(0,f.useRef)([]);E.current=m;const L=(0,f.useRef)(r);L.current=r,(0,f.useEffect)(()=>{let e=!1;if(r.length<J){const a=$(r);return e||S(a),()=>{e=!0}}S([]);const i=setTimeout(()=>{if(e)return;const a=$(r);e||S(a)},0);return()=>{e=!0,clearTimeout(i)}},[r]);const x=B({count:m.length,getScrollElement:()=>l.current,estimateSize:()=>T,overscan:Q});(0,f.useEffect)(()=>{x.measure()},[T,x]),(0,f.useEffect)(()=>{if(!p)return;const e=l.current;if(!e)return;const i=Y({theme:n});i.observe(e);const a=requestAnimationFrame(()=>i.observe(e));return()=>{cancelAnimationFrame(a),i.disconnect()}},[n,m,p]),(0,f.useImperativeHandle)(g,()=>({getPageCount:()=>E.current.length,findInContent:(e,i)=>U(L.current,e,E.current,i),scrollToMatch:e=>{if(!e)return;const i=e.blockIndex;i<0||i>=E.current.length||(x.scrollToIndex(i,{align:"center"}),requestAnimationFrame(()=>{const a=l.current;if(!a)return;const _=a.querySelector(`[data-virtual-page="${i}"]`);if(!_)return;const C=_.querySelector(`.${v}`);if(!C)return;const y=X(C,e.offsetWithinBlock,e.length);G(y)}))},getTopLine:()=>{const e=l.current;if(!e)return 1;const i=w.current/80,a=E.current,_=a.length?a[a.length-1].endLine:1,C=Math.floor(e.scrollTop/i)+1;return Math.min(Math.max(1,C),Math.max(1,_))},scrollToLine:e=>{const i=l.current;if(!i)return;const a=w.current/80;i.scrollTop=Math.max(0,(e-1)*a)}}),[x]);const M=(0,f.useCallback)(e=>{l.current=e,c&&(c.current=e)},[c]),N=(0,f.useMemo)(()=>W(n,h,d),[n,h,d]),j=(0,f.useCallback)(e=>{const i=[];for(let a=e.startLine;a<e.endLine;a++)i.push(String(a+1));return i.join(`
`)},[]),k=e=>{const i=e.lines.join(`
`);return p?(0,u.jsxs)(u.Fragment,{children:[(0,u.jsx)("div",{className:A,children:j(e)}),(0,u.jsx)("div",{className:v,children:(0,u.jsx)("pre",{children:(0,u.jsx)("code",{className:`language-${s}`,dangerouslySetInnerHTML:{__html:ee(i)}})})})]}):(0,u.jsxs)(u.Fragment,{children:[(0,u.jsx)("div",{className:A,children:j(e)}),(0,u.jsx)("div",{className:v,children:i})]})},H=x.getTotalSize(),R=x.getVirtualItems();return(0,u.jsxs)("div",{ref:M,className:"file-preview-content text-fast-root","data-testid":"text-fast-root",style:{height:"100%",overflow:"auto",position:"relative"},children:[(0,u.jsx)("style",{children:N}),m.length===0?(0,u.jsx)("div",{"data-testid":"text-fast-skeleton",style:{padding:"24px",color:n.colors.textDim,fontSize:"0.8125rem"},children:"Parsing large file…"}):(0,u.jsx)("div",{style:{height:`${H}px`,width:"100%",position:"relative"},children:R.map(e=>{const i=m[e.index];return(0,u.jsx)("div",{"data-virtual-page":e.index,className:P,style:{position:"absolute",top:0,left:0,width:"100%",transform:`translateY(${e.start}px)`,height:`${T}px`},children:k(i)},i.id)})})]})});export{oe as TextPreviewFast,oe as default};

//# sourceMappingURL=textFast-BgykgWaW.js.map