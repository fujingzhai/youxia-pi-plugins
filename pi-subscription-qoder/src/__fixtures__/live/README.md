# Qoder protocol replay fixtures

These JSON files preserve the four protocol interactions used by this provider:

1. PAT to job-token exchange
2. userinfo/identity lookup
3. model catalog
4. streaming chat (including Qoder's outer SSE envelope and JSON-string `body`)

`sample-global.json` and `sample-cn.json` are deliberately hand-authored examples,
identified by `"source": "sample"` and `"recordedAt": null`. They are not claimed
to be captures of live traffic. Offline unit tests replay these files for regression testing.
