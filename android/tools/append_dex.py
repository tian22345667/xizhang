import zipfile, sys
base, dex = sys.argv[1], sys.argv[2]
z = zipfile.ZipFile(base, 'a', zipfile.ZIP_DEFLATED)
if 'classes.dex' in z.namelist():
    raise SystemExit('classes.dex already present in base.apk')
z.write(dex, 'classes.dex')
z.close()
print('appended classes.dex')
