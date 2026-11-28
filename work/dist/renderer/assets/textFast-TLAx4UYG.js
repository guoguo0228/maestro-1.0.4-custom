import{a as e}from"./rolldown-runtime-BWaJ3C7D.js";import{o as t,s as n}from"./vendor-diff-CKYzT_-8.js";import{Nt as r,kt as i}from"./index-Bvvul4zH.js";import{n as a,t as o}from"./scrollToOffset-CdWmYn03.js";import{t as s}from"./lazyShikiObserver-CJhzvTTr.js";var c=e(n());function l(e,t=80){if(!e)return[];if(t<=0)throw Error(`linesPerPage must be a positive integer`);let n=[0];for(let t=0;t<e.length;t++)e.charCodeAt(t)===10&&n.push(t+1);let r=n.length,i=[];for(let a=0;a<r;a+=t){let o=Math.min(a+t,r),s=[];for(let t=a;t<o;t++){let r=n[t],i=t+1<n.length?n[t+1]-1:e.length;s.push(e.slice(r,i))}let c=n[a],l=o<n.length?n[o]:e.length;i.push({id:i.length,startLine:a,endLine:o,lines:s,sourceStart:c,sourceEnd:l})}return i}function u(e,t){if(e.length===0)return 0;let n=0,r=e.length-1;for(;n<=r;){let i=n+r>>>1,a=e[i];if(t<a.sourceStart)r=i-1;else if(t>=a.sourceEnd)n=i+1;else return i}return n>=e.length?e.length-1:r<0?0:n}function d(e){return s({theme:e.theme,componentName:`textFast/codeHighlighter`})}function f(e,t,n){let r=u(e,t),i=e[r]?.sourceStart??0;return{sourceOffset:t,length:n,blockIndex:r,offsetWithinBlock:Math.max(0,t-i)}}function p(e,t,n,r={}){if(!t)return[];if(r.regex){let{regex:a}=i(t,{regex:!0,caseSensitive:r.caseSensitive});if(!a)return[];let o=[],s;for(;(s=a.exec(e))!==null;)s[0].length===0?a.lastIndex++:o.push(f(n,s.index,s[0].length));return o}let a=r.caseSensitive?t:t.toLowerCase(),o=r.caseSensitive?e:e.toLowerCase(),s=[],c=0;for(;c<=o.length;){let e=o.indexOf(a,c);if(e===-1)break;s.push(f(n,e,t.length)),c=e+Math.max(1,a.length)}return s}var m=`text-fast-page`,h=`text-fast-gutter`,g=`text-fast-content`,_=1.6;function v(e,t=1,n=13){let r=e.colors;return`
		.${m} {
			display: grid;
			grid-template-columns: auto 1fr;
			font-family: inherit;
			font-size: ${Math.round(n*t*10)/10}px;
			line-height: ${_};
			color: ${r.textMain};
		}
		.${h} {
			user-select: none;
			padding: 0 12px 0 16px;
			text-align: right;
			color: ${r.textDim};
			opacity: 0.7;
			border-right: 1px solid ${r.border};
			background-color: ${r.bgActivity};
			white-space: pre;
		}
		.${g} {
			padding: 0 16px;
			white-space: pre;
			overflow-x: auto;
		}
		.${g} pre {
			margin: 0;
			padding: 0;
			background: transparent;
			color: inherit;
			font-family: inherit;
			font-size: inherit;
			line-height: inherit;
		}
		.${g} pre code {
			background: transparent;
			padding: 0;
			font-family: inherit;
			font-size: inherit;
		}
	`}var y=t(),b=65536;function x(e,t){return Math.ceil(80*t*e*_)}var S=1;function C(e){return e!==`text`&&e!==`markdown`}function w(e){return e.replace(/&/g,`&amp;`).replace(/</g,`&lt;`).replace(/>/g,`&gt;`).replace(/"/g,`&quot;`)}var T=(0,c.forwardRef)(function({content:e,language:t,theme:n,containerRef:i,filePath:s,fontScale:u=1,baseFontPx:f=13},_){let T=C(t),E=(0,c.useRef)(null),[D,O]=(0,c.useState)([]),k=x(u,f),A=(0,c.useRef)(k);A.current=k;let j=(0,c.useRef)([]);j.current=D;let M=(0,c.useRef)(e);M.current=e,(0,c.useEffect)(()=>{let t=!1;if(e.length<b){let n=l(e);return t||O(n),()=>{t=!0}}O([]);let n=setTimeout(()=>{if(t)return;let n=l(e);t||O(n)},0);return()=>{t=!0,clearTimeout(n)}},[e]);let N=r({count:D.length,getScrollElement:()=>E.current,estimateSize:()=>k,overscan:S});(0,c.useEffect)(()=>{N.measure()},[k,N]),(0,c.useEffect)(()=>{if(!T)return;let e=E.current;if(!e)return;let t=d({theme:n});t.observe(e);let r=requestAnimationFrame(()=>t.observe(e));return()=>{cancelAnimationFrame(r),t.disconnect()}},[n,D,T]),(0,c.useImperativeHandle)(_,()=>({getPageCount:()=>j.current.length,findInContent:(e,t)=>p(M.current,e,j.current,t),scrollToMatch:e=>{if(!e)return;let t=e.blockIndex;t<0||t>=j.current.length||(N.scrollToIndex(t,{align:`center`}),requestAnimationFrame(()=>{let n=E.current;if(!n)return;let r=n.querySelector(`[data-virtual-page="${t}"]`);if(!r)return;let i=r.querySelector(`.${g}`);if(!i)return;let s=o(i,e.offsetWithinBlock,e.length);a(s)}))},getTopLine:()=>{let e=E.current;if(!e)return 1;let t=A.current/80,n=j.current,r=n.length?n[n.length-1].endLine:1,i=Math.floor(e.scrollTop/t)+1;return Math.min(Math.max(1,i),Math.max(1,r))},scrollToLine:e=>{let t=E.current;if(!t)return;let n=A.current/80;t.scrollTop=Math.max(0,(e-1)*n)}}),[N]);let P=(0,c.useCallback)(e=>{E.current=e,i&&(i.current=e)},[i]),F=(0,c.useMemo)(()=>v(n,u,f),[n,u,f]),I=(0,c.useCallback)(e=>{let t=[];for(let n=e.startLine;n<e.endLine;n++)t.push(String(n+1));return t.join(`
`)},[]),L=e=>{let n=e.lines.join(`
`);return T?(0,y.jsxs)(y.Fragment,{children:[(0,y.jsx)(`div`,{className:h,children:I(e)}),(0,y.jsx)(`div`,{className:g,children:(0,y.jsx)(`pre`,{children:(0,y.jsx)(`code`,{className:`language-${t}`,dangerouslySetInnerHTML:{__html:w(n)}})})})]}):(0,y.jsxs)(y.Fragment,{children:[(0,y.jsx)(`div`,{className:h,children:I(e)}),(0,y.jsx)(`div`,{className:g,children:n})]})},R=N.getTotalSize(),z=N.getVirtualItems();return(0,y.jsxs)(`div`,{ref:P,className:`file-preview-content text-fast-root`,"data-testid":`text-fast-root`,style:{height:`100%`,overflow:`auto`,position:`relative`},children:[(0,y.jsx)(`style`,{children:F}),D.length===0?(0,y.jsx)(`div`,{"data-testid":`text-fast-skeleton`,style:{padding:`24px`,color:n.colors.textDim,fontSize:`0.8125rem`},children:`解析大文件……`}):(0,y.jsx)(`div`,{style:{height:`${R}px`,width:`100%`,position:`relative`},children:z.map(e=>{let t=D[e.index];return(0,y.jsx)(`div`,{"data-virtual-page":e.index,className:m,style:{position:`absolute`,top:0,left:0,width:`100%`,transform:`translateY(${e.start}px)`,height:`${k}px`},children:L(t)},t.id)})})]})});export{T as TextPreviewFast,T as default};