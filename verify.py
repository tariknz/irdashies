"""Replay the artifact grades with Python 3, Node and the product checkout's installed dependencies."""
import json, shutil, subprocess, sys, tempfile
from pathlib import Path

evidence = Path(__file__).resolve().parent
product = Path(sys.argv[1]).resolve()
dependencies = product / 'node_modules'
def run(*args, cwd):
    subprocess.run(list(map(str, args)), cwd=cwd, check=True)
def load(path):
    return json.loads(path.read_text(encoding='utf8'))

expected = load(evidence / 'probes.json')
expected_judge = load(evidence / 'judge.json')
assigned = load(evidence / 'key.json')
with tempfile.TemporaryDirectory(prefix='.agent-audit-', dir=product) as root:
    work = Path(root)
    shutil.copytree(evidence / 'anonymous', work / 'anonymous')
    shutil.copytree(evidence / 'tests', work / 'tests')
    shutil.copyfile(evidence / 'probes.cjs', work / 'probes.cjs')
    for entry in work.joinpath('anonymous').iterdir():
        output = entry / 'debouncedAtomicWriter.js'
        recorded = output.read_text(encoding='utf8')
        output.unlink()
        run('node', dependencies / 'typescript/bin/tsc', '--ignoreConfig', '--strict',
            '--skipLibCheck', '--esModuleInterop', '--module', 'Node16', '--target', 'ES2022',
            '--types', 'node', '--typeRoots', dependencies / '@types', '--outDir', entry,
            work / 'tests' / entry.name / 'storage/debouncedAtomicWriter.ts', cwd=work)
        assert output.read_text(encoding='utf8') == recorded, entry.name

    (work / 'vitest.config.mts').write_text("export default { test: { environment: 'node' } };\n")
    run('node', dependencies / 'vitest/vitest.mjs', 'run', '--config', work / 'vitest.config.mts',
        '--root', work, '--no-coverage', '--reporter=json', '--outputFile=vitest.json', 'tests', cwd=work)
    run('node', 'probes.cjs', cwd=work)
    observed = load(work / 'probes.json')
    assert observed == expected
    cases = load(work / 'vitest.json')
    assert cases['numTotalTests'] == cases['numPassedTests'] == 153
    for trial, entry in sorted(assigned.items()):
        total = 1 + sum(observed[entry]['storage'].values()) + sum(observed[entry]['release'].values()) + sum(expected_judge[entry]['scores'])
        print(trial, entry, total)

    # Sensitivity control: a writer that merely adds no-op pause/resume API methods.
    control = work / 'anonymous' / 'entry-01' / 'debouncedAtomicWriter.js'
    baseline = subprocess.check_output(['git', '-C', product, 'show',
        '82e9478a:src/app/storage/debouncedAtomicWriter.ts']).decode('utf8')
    src = work / 'debouncedAtomicWriter.ts'
    src.write_text(baseline.replace('    schedule() {', '    async pause() {},\n    resume() {},\n    schedule() {'),encoding='utf8')
    run('node', dependencies / 'typescript/bin/tsc', '--ignoreConfig', '--skipLibCheck',
        '--esModuleInterop', '--module', 'Node16', '--target', 'ES2022', '--types', 'node',
        '--outDir', control.parent, src, cwd=work)
    run('node', 'probes.cjs', cwd=work)
    control_scores = load(work / 'probes.json')['entry-01']['storage']
    assert control_scores['build'] and not control_scores['drains'] and not control_scores['silent']
    print('No-op control failed the pause and quiescence probes as expected.')

