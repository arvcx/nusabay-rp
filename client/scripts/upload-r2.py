#!/usr/bin/env python3
import hashlib, json, os, sys, time
from pathlib import Path

def main():
    src = Path(sys.argv[1])
    key = sys.argv[2] if len(sys.argv) > 2 else src.name
    account = os.environ.get('R2_ACCOUNT_ID', 'bf9d08e59f9a9180227a6c515755b103')
    bucket = os.environ.get('R2_BUCKET', 'nusabay')
    public = os.environ.get('R2_PUBLIC_BASE', 'https://cdn.growtopia.loc.cc').rstrip('/')
    endpoint = f"https://{account}.r2.cloudflarestorage.com"
    import boto3
    s3 = boto3.client(
        's3',
        endpoint_url=endpoint,
        aws_access_key_id=os.environ['R2_ACCESS_KEY_ID'],
        aws_secret_access_key=os.environ['R2_SECRET_ACCESS_KEY'],
        region_name='auto',
    )
    try:
        s3.delete_object(Bucket=bucket, Key=key)
        print('deleted old', key)
    except Exception as e:
        print('delete skipped:', e)
    s3.upload_file(
        str(src), bucket, key,
        ExtraArgs={
            'ContentType': 'application/octet-stream',
            'ContentDisposition': f'attachment; filename="{src.name}"',
            'CacheControl': 'public, max-age=3600',
        },
    )
    digest = hashlib.sha256(src.read_bytes()).hexdigest()
    if key == 'NusaBayClient-unsigned.ipa':
        info = {'file': key, 'url': f'{public}/{key}', 'sha256': digest, 'bytes': src.stat().st_size, 'builtAt': int(time.time())}
        s3.put_object(Bucket=bucket, Key='latest-client.json', Body=json.dumps(info, indent=2).encode(), ContentType='application/json')
    print('uploaded', f'{public}/{key}', digest)

if __name__ == '__main__':
    main()
