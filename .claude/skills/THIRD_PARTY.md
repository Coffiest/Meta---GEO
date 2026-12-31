# 外部から取り込んだスキル

更新する時は、公式の置き場所から取り直し、SkillSpector と目視で検査してから差し替える。

| スキル | 公式 | 取り込んだ版 | ライセンス | 変更点 |
|---|---|---|---|---|
| security-audit | https://github.com/cloudflare/security-audit-skill | ff8913c(2026-12-17) | MIT | テスト(`*.test.*`)を除いた |
| apple-design | https://github.com/emilkowalski/skills | 3ee2f06(2026-12-27) | MIT | 末尾の「付録: 質感の素材集」、`textures.md`、`scripts/` はこのリポジトリで足したもの。更新しても消さない |
| animation-vocabulary | 同上 | 同上 | MIT | なし |
| ponytail | https://github.com/DietrichGebert/ponytail | c018488(2026-12-14) | MIT | フックは入れていない。コードを書く作業で自動で使う(オーナー指示 2026-12-31) |
| grilling(grill-me が呼ぶ本体) | https://github.com/mattpocock/skills | 558baad(2026-12-28) | MIT | 絵文字を外した |

検査: `uvx --python 3.13 --from git+https://github.com/NVIDIA/SkillSpector.git skillspector scan <フォルダ> --no-llm`

security-audit は点数が 100(危険)と出る。攻撃の手口や認証ファイルの名前を説明する文書そのものに反応した誤検出と判断した。外部への通信は `deps/scan-deps.cjs` だけで、`--yes` を付けた時に公開パッケージの名前と版を送る。
