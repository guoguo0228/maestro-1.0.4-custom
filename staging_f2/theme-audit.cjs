'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');

module.exports=async function auditThemes(page,evidence){
    async function evaluate(expression) {
        const reply=await page.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
        if(reply.exceptionDetails)throw Error(reply.exceptionDetails.exception?.description||reply.exceptionDetails.text);
        return reply.result.value;
    }
    for(let attempt=0;attempt<200;attempt++){
        if(await evaluate('Boolean(window.audit?.ready && window.themeAudit)'))break;
        const faults=await evaluate('window.audit?.faults');
        if(faults?.length)throw Error(faults.join('\n'));
        await delay(25);
    }
    evidence.browser=(await page.send('Browser.getVersion')).product;
    const ids=await evaluate('window.themeAudit.ids');
    assert.equal(new Set(ids).size,20);
    await evaluate('themeAudit.prepare()');
    await page.send('DOM.enable');await page.send('CSS.enable');
    const {root}=await page.send('DOM.getDocument');
    const themes=evidence.themes=[];
    for(const id of ids) {
        const transition=await evaluate('themeAudit.select('+JSON.stringify(id)+')');
        const samples=await evaluate('themeAudit.surfaces()');
        for(const cls of ['.mss-btn-primary','.mss-btn-warn','.mss-btn-ghost']){
            const selector=JSON.stringify(cls);
            const {nodeId}=await page.send('DOM.querySelector',{nodeId:root.nodeId,selector:'.mss-card '+cls});
            await page.send('CSS.forcePseudoState',{nodeId,forcedPseudoClasses:['hover']});
            const {matchedCSSRules}=await page.send('CSS.getMatchedStylesForNode',{nodeId});
            assert.ok(matchedCSSRules.some(m=>m.matchingSelectors.some(i=>m.rule.selectorList.selectors[i].text===cls+':hover')),cls+' hover rule not applied');
            samples.push(...await evaluate('themeAudit.hover('+selector+')'));
            await page.send('CSS.forcePseudoState',{nodeId,forcedPseudoClasses:[]});
        }
        const minimum=kind=>samples.filter(s=>s.kind===kind).reduce((a,b)=>a.ratio<b.ratio?a:b);
        const failures=samples.filter(s=>!s.pass);
        themes.push({transition,textMinimum:minimum('text'),borderMinimum:minimum('border'),failures,samples});
        if(id==='solarized-light'||id==='indigo-blue'){
            const clip=await evaluate('themeAudit.example('+(id==='solarized-light')+')');
            const {data}=await page.send('Page.captureScreenshot',{format:'png',clip,captureBeyondViewport:true});
            fs.writeFileSync(path.join(__dirname,'theme-'+id+'.png'),Buffer.from(data,'base64'));
        }
        await evaluate('themeAudit.reopen()');
    }
    evidence.typography=await evaluate('themeAudit.typography()');
    evidence.runtimeFaults=await evaluate('window.audit.faults');
    evidence.defects=themes.flatMap(t=>t.failures.map(f=>({id:t.transition.id,...f})));
    console.table(themes.map(t=>({theme:t.transition.id,mode:t.transition.mode,
        text:t.textMinimum.ratio.toFixed(3),border:t.borderMinimum.ratio.toFixed(3),failures:t.failures.length})));
    assert.deepEqual(evidence.runtimeFaults,[]);
    assert.ok(evidence.typography.multiplier && evidence.typography.inheritedParents && evidence.typography.interfaceFont,'root scaling or family inheritance failed');
    assert.equal(evidence.defects.length,0,'computed contrast below threshold; see theme-browser-results.json');
};
