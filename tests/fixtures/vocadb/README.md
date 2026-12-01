# VocaDB 실제 응답 샘플

2026-12-01 `https://vocadb.net/api/...` 에서 `lang=Default` 로 받은 실제 응답이다.
용량을 줄이기 위해 `items` 배열에서 일부 항목만 남겼고(항목 내부 필드는 손대지 않음),
`totalCount` 는 원래 값 그대로다.

| 파일 | 요청 |
|---|---|
| `songs_ryo_original_sample.json` | `/api/songs?songTypes=Original&artistId[]=67&fields=Artists,PVs&sort=PublishDate&getTotalCount=true&maxResults=200` 중 3곡 |
| `artists_search_miku_voicebanks.json` | `/api/artists?query=Hatsune Miku&artistTypes=Vocaloid,UTAU,CeVIO,SynthesizerV,NEUTRINO,VoiSona,NewType,ACEVirtualSinger,OtherVoiceSynthesizer&preferAccurateMatches=true&sort=SongCount&fields=BaseVoicebank&maxResults=10&getTotalCount=true` |
| `artists_search_ryo_producers.json` | `/api/artists?query=ryo&artistTypes=Producer,Circle,OtherGroup,Band&preferAccurateMatches=true&sort=SongCount&maxResults=5&getTotalCount=true` |
| `artists_search_miku_names.json` | `/api/artists?query=Hatsune Miku&artistTypes=Vocaloid,UTAU,CeVIO,SynthesizerV&fields=Names,BaseVoicebank&maxResults=5&getTotalCount=true` |
| `artist_75.json`, `artist_84429.json` | `/api/artists/{id}?fields=BaseVoicebank` |
