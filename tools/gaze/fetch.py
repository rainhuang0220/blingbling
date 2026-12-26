from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import urllib.request as u, time, hashlib
base = Path(__file__).resolve().parent
expected = {path: digest for digest, path in [row.split('  ',1) for row in (base / 'upstream.sha256').read_text().splitlines()]}
sha = 'b1fbbaeb0118ae399236177db0ce7d4efaddbdfe'
paths = [
    'LICENSE', 'js/README.md','js/src/WebEyeTrack.ts','js/src/BlazeGaze.ts','js/src/cpuGazeMlp.ts',
    'js/src/utils/mathUtils.ts','js/src/config.ts','js/src/utils/filter.ts','js/src/utils/safeSVD.ts',
    'js/examples/minimal-example/public/web/model.json',
    'js/examples/minimal-example/public/web/group1-shard1of1.bin',
]
def fetch(p):
    url='https://raw.githubusercontent.com/RedForestAI/WebEyeTrack/'+sha+'/'+p
    f=base / 'upstream' / p
    f.parent.mkdir(parents=True,exist_ok=True)
    for _ in range(3):
        try:
            with u.urlopen(url,timeout=30) as r:
                d=r.read()
            if hashlib.sha256(d).hexdigest() != expected['upstream/'+p]:
                raise ValueError(f'Unexpected upstream checksum for {p}')
            f.write_bytes(d)
            print(f,len(d),hashlib.sha256(d).hexdigest(),flush=True)
            return
        except Exception as e:
            print(f,e,flush=True)
            time.sleep(1)
    raise RuntimeError(p)
if __name__=='__main__':
    with ThreadPoolExecutor(6) as pool:
        list(pool.map(fetch,paths))
