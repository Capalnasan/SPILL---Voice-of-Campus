import path from 'node:path';
import { pathToFileURL } from 'node:url';
const root=path.resolve(import.meta.dirname,'..');
const skill='C:/Users/capal/.codex/plugins/cache/openai-primary-runtime/presentations/26.1123.11515/skills/presentations';
const runtime='C:/Users/capal/.cache/codex-runtimes/codex-primary-runtime/dependencies';
const { finalizePresentation }=await import(pathToFileURL(path.join(skill,'container_tools/artifact_tool_utils.mjs')).href);
const result=await finalizePresentation({
 workspaceDir:root,candidatePath:path.join(import.meta.dirname,'candidate.pptx'),finalPath:path.join(root,'presentations','Spill_From_Zero_to_Production.pptx'),
 pythonExecutable:path.join(runtime,'python/python.exe'),
 integrityValidatorPath:path.join(skill,'container_tools/inspect_presentation_package_integrity.py'),
 layoutValidatorPath:path.join(skill,'container_tools/inspect_presentation_layout_geometry.py'),
 layoutArgs:['--expected-slide-size-emu','12192000,6858000','--validate-bullet-geometry','--validate-heading-fit','--require-native-table-slide','14','--require-native-table-slide','15'],
 requiredNativeTableOwnerSlides:[14,15], requiredNativeChartOwnerSlides:[], explicitTotalSlideCount:18,
 fontPolicy:{basis:'design',families:['Arial']},verifyArtifactToolImport:true,receiptPath:path.join(import.meta.dirname,'validation.json')
});
console.log(JSON.stringify(result,null,2));
