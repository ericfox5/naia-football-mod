# Read-only on the archive: copy one entry's stored bytes to a file (inflated when zlib and usize > csize).
# usage: python -I carve_entry.py <archive.ast> <entryHashHex> <out>
import sys, os, hashlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fe_bgfa import read_entry, inflate
raw, e = read_entry(sys.argv[1], int(sys.argv[2], 16))
data = inflate(raw) if e['usize'] != e['csize'] else raw
os.makedirs(os.path.dirname(os.path.abspath(sys.argv[3])), exist_ok=True)
open(sys.argv[3], 'wb').write(data)
print(sys.argv[2], 'index', e['index'], 'off', e['off'], 'csize', e['csize'], 'usize', e['usize'], 'sha256', hashlib.sha256(raw).hexdigest())
