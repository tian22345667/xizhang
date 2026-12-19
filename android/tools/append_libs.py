import os
import sys
import zipfile

apk, libdir = sys.argv[1], sys.argv[2]
z = zipfile.ZipFile(apk, 'a', zipfile.ZIP_DEFLATED)
names = set(z.namelist())
added = 0
for f in sorted(os.listdir(libdir)):
    if not f.endswith('.so'):
        continue
    arc = 'lib/arm64-v8a/' + f
    if arc in names:
        continue
    z.write(os.path.join(libdir, f), arc)
    added += 1
z.close()
print('appended %d native lib(s)' % added)
