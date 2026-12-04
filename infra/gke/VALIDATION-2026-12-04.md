# Finalisation Terraform du 4 décembre 2026

**Référence historique du commit dd4b920, profil e2-medium.** La poursuite de
l'objectif e2-small, les mesures détaillées, les tests et les plans suivants
sont dans le [nouveau rapport](E2-SMALL-VALIDATION.md). La migration e2-small
reste bloquée ; les [commandes opérateur](MIGRATION.md) sont actualisées.

[Procédure PowerShell et rollback](MIGRATION.md) · [Architecture](README.md)

## Synchronisation et périmètre

La branche `feat/terraform-gke-node-pools-optimization` a été synchronisée avec
`origin/main` **93dc08b7ccf1be8dca7dce32bf9198801d36087c** : six commits depuis
69153ff, sans conflit. Le workflow `runner-probe.yml`, les derniers rapports
SAST et le lock Discord (`ws` 8.23.1) sont conservés intégralement. Aucun fichier
supprimé de main n'est réintroduit. Les deux commits d'optimisation existants
faa74f4 et c01ca17 restent dans l'historique ; un unique commit de fusion signé
regroupe cette synchronisation et la finalisation, sans réécriture distante.

L'audit réel a aussi révélé des changements déployés depuis la branche de l'équipe
[`ci/gke-deploy`, PR #39](https://github.com/Julian52575/masterpoulet-serverless-pixelwar/pull/39),
encore absents de main. Les définitions existantes `helm_release.arc_metrics`
et son chart sont reprises depuis **ea75f36e72e461743db33885e02a5b9069e93f60**,
avec les endpoints métriques ARC, l'observabilité GKE et le correctif de stockage
éphémère des runners **2Gi/6Gi**. Aucun workflow de déploiement de cette autre
branche n'est importé. Le premier plan aurait détruit arc-metrics et désactivé
Managed Prometheus : ces régressions ont été corrigées avant publication.

Après constat de capacité insuffisante, l'utilisateur a explicitement autorisé
**e2-medium** pour system, en conservant l'observabilité et sans apply.
Le choix e2-small du 20 novembre est donc remplacé dans les deux tfvars, le
défaut et les tests. Les workers conservent e2-standard-2, 30 Go et total 0–2.
System reste un seul nœud fixe de 30 Go, sans autoscaling ; aucun troisième pool.

## État réellement constaté

Lectures API GCP, Kubernetes, IAM/WIF et GCS le 4 décembre, vers 18h20–18h30 CET.
Les listes PROD ont réussi ; l'absence de ressources n'est pas un refus d'accès.

| Élément | DEV | PROD |
| --- | --- | --- |
| Cluster | masterpoulet-dev-gke, europe-west1-b, RUNNING, 1.36.4-gke.2377000 | Aucun cluster ; masterpoulet-prod-gke absent |
| Pools | Un seul github-runners, 1 e2-standard-2, 30 Go, autoscaling 1–2 ; pas de system | Aucun |
| Réseau ciblé | VPC/subnet et secondaires présents ; Private Google Access activé | VPC/subnet Masterpoulet absents ; réseau default conservé |
| Router/NAT | Présents, AUTO_ONLY, ALL_IP_RANGES sur le subnet GKE | Absents |
| Kubernetes | 21 pods, aucun workload Pixel War ni runner actif | Aucun cluster à inventorier |
| ARC | arc, arc-metrics et masterpoulet-dev-gke déployés ; controller/listener sur workers | Absents avec le cluster |
| Stockage CSI | 0 PV, 0 PVC, 0 VolumeAttachment ; aucun volume NFS dans les pods | Sans objet |
| Observabilité | Logs WORKLOADS, Managed Prometheus, kube-state-metrics, deux PodMonitoring ARC | Pas de cluster ; IAM/WIF encore présents |

Les journaux d'audit PROD montrent DeleteCluster demandé à **13h14 CET** et
terminé à **13h19**, puis suppression du VPC à **13h20–13h21** le 4 décembre.
Ces actions précèdent cette session. Aucun apply, destroy, import ou écriture de
state de ressources n'a été exécuté ici. Ne pas restaurer l'ancien state ni
présenter PROD comme une migration d'un cluster existant.

### Backends, propriété et identités

Les six backends foundation/GKE/runners ont été initialisés avec leur fichier
versionné, bucket/préfixe contrôlés et workspace **default**. Aucun backend local
substitué ni `-refresh=false`, `-lock=false` ou migration de state.

| State GCS | Serial | Ressources dans le state |
| --- | ---: | --- |
| masterpoulet_bucket / foundation/dev | 44 | 5 gérées : API Compute, VPC, subnet, Router, NAT |
| masterpoulet_bucket / gke/dev | 9 | 5 gérées et 2 data sources ; cluster/pool/API/IAM/SA existants |
| masterpoulet_bucket / runners/dev | 12 | 3 releases Helm, dont arc_metrics |
| masterpoulet_prod_bucket / foundation/prod | 12 | 0 |
| masterpoulet_prod_bucket / gke/prod | 12 | 0 |
| masterpoulet_prod_bucket / runners/prod | 5 | 0 |

Les buckets de state et leur versioning sont conservés. Les pools/provider WIF
GitHub sont ACTIVE dans les deux projets, issuer token.actions.githubusercontent.com ;
condition repository restreinte au dépôt, complétée par environment=prod en PROD.
Les comptes terraform-deployer et leurs bindings existent ; le SA des nœuds DEV
et son rôle container.defaultNodeServiceAccount sont présents. Le SA des nœuds
PROD a disparu avec la stack GKE. Les providers GKE conservent GKE_METADATA et
Workload Identity. Aucun changement bootstrap, WIF ou identité de job n'est prévu.
Les permissions de lecture de l'opérateur ne prouvent pas ses droits d'apply.

Quotas régionaux observés : CPUS 2/200 DEV et 0/200 PROD ; INSTANCES 1/24 et
0/24 ; DISKS_TOTAL_GB 30/4096 et 0/4096 ; E2_CPUS 0/24 dans les deux régions.
Ces compteurs ne garantissent pas le stock instantané de la zone. Trois VM
maximum sont prévues par cluster, avec 32 pods/nœud et ranges /21 conservés.

### Scale-down et réseau

Les logs autoscaler identifient le listener `masterpoulet-dev-gke-6b587ddc-listener`
(`no.scale.down.node.pod.not.backed.by.controller`, 3 décembre) et le pod
`kube-dns-8655c95c6f-n8n29` (`no.scale.down.node.pod.kube.system.unmovable`,
4 décembre à 12h18 CET). Ces messages concernent les incarnations de pods au
moment du log. Le minimum 1 du pool interdit également le retour à zéro.
Le listener doit vivre sur system ; les pods système doivent pouvoir y tenir.
Ne pas ajouter safe-to-evict=true aux agents pour masquer ce diagnostic.

DEV dispose du NAT et d'une route Internet ; ARC est Ready et ses logs attestent
de runners récemment réconciliés. Cela ne remplace pas un test de pull GHCR
et de lancement depuis zéro après migration. Le smoke test manuel vérifie
Linux, HTTPS GitHub et la réponse 401 attendue de l'API GHCR non authentifiée.
PROD n'a actuellement ni nœud ni réseau : aucune connectivité runner n'y est
testable. Les tests réseau réels et de scale-to-zero restent à l'opérateur.

## Audit individuel des 21 pods DEV

L'[audit historique des 18 pods](README.md#audit-individuel-et-budget-e2-small)
est conservé, avec mesures et limites. Trois pods d'observabilité s'y ajoutent.
Requests effectives : somme des conteneurs actifs et init sidecars Always,
maximum avec les phases init classiques, plus overhead. Les unités M décimales
sont converties en Mi ; les requests ne sont pas un plafond de consommation.

| Pod | CPU demandé | RAM demandée |
| --- | ---: | ---: |
| arc-systems / arc-gha-rs-controller-9b7bd84b-hkv85 | 100m | 128.00Mi |
| arc-systems / masterpoulet-dev-gke-6b587ddc-listener | 100m | 128.00Mi |
| gke-managed-cim / kube-state-metrics-0 | 105m | 130.00Mi |
| gmp-system / collector-dcvth | 5m | 34.33Mi |
| gmp-system / gmp-operator-59668476dc-m7lzh | 1m | 15.26Mi |
| kube-system / anetd-5jtpc | 205m | 230.00Mi |
| kube-system / antrea-controller-horizontal-autoscaler-6bb9985796-pdgkw | 10m | 0.00Mi |
| kube-system / event-exporter-gke-8455577985-4sh7x | 3m | 100.00Mi |
| kube-system / filestore-lock-release-controller-8b655fb46-kg8cb | 10m | 40.00Mi |
| kube-system / filestore-node-c59hw | 25m | 160.00Mi |
| kube-system / fluentbit-gke-smggj | 105m | 230.00Mi |
| kube-system / gke-metadata-server-rbpxv | 100m | 100.00Mi |
| kube-system / gke-metrics-agent-7wwtg | 21m | 145.00Mi |
| kube-system / konnectivity-agent-69df6565b7-wtkc2 | 15m | 60.00Mi |
| kube-system / konnectivity-agent-autoscaler-6dfcb45f99-85vs2 | 10m | 9.54Mi |
| kube-system / kube-dns-8655c95c6f-c7zbb | 110m | 115.00Mi |
| kube-system / kube-dns-autoscaler-6c8c49dbdc-dv682 | 20m | 10.00Mi |
| kube-system / metrics-server-v1.36.0-758c886c7c-f65cd | 43m | 55.00Mi |
| kube-system / netd-65bp5 | 8m | 65.00Mi |
| kube-system / node-local-dns-67kpg | 30m | 50.00Mi |
| kube-system / pdcsi-node-lzmqz | 15m | 50.00Mi |

Tous étaient Running, sans pod applicatif ni volume persistant. Les limites des
18 composants historiques sont inchangées. Les nouveaux conteneurs sont :
kube-state-metrics request 100m/100Mi, limite RAM 500Mi ; ksm collector 5m/30Mi,
limites 1 CPU/30Mi ; Prometheus 4m/32M, limite RAM 3G ; config-reloader 1m/4M,
limite RAM 32M ; GMP operator 1m/16M, limite RAM 2G. Leurs limites ne garantissent
pas qu'un nœud ne subira jamais de pression ; surveiller l'usage réel.

### Budget final et décision e2-medium

| Poste | CPU mCPU | RAM MiB |
| --- | ---: | ---: |
| Snapshot des 21 pods | 1 041 | 1 855,13 |
| Retrait Filestore et PD CSI toujours inutilisés | −50 | −250 |
| Retrait NodeLocal DNS facultatif | −30 | −50 |
| ARC : deux requests 100m/128Mi → 25m/64Mi | −150 | −128 |
| **État stable cible, 17 pods** | **811** | **1 427,13** |
| Plus grand rollout individuel identifié : DNS | +110 | +115 |
| **Besoin minimal connu pendant rollout DNS** | **921** | **1 542,13** |

Les maxima CPU alignés sur 60s, sur les dernières 48h, sont 6,48m controller et
2,35m listener (2 880 points par série). Les 25m gardent une marge par rapport
à ces mesures et les limites restent 500m/256Mi. Aucun agent GKE n'est réduit.
Les requests RAM ARC restent 64Mi ; revalider sous deux vrais jobs.

Sur GKE 1.36, l'e2-small donne au mieux environ 1 436Mi/940m allocatables : le
rollout DNS dépasse sa RAM. Avec les anciennes requests ARC 50m, il dépassait
aussi le CPU (971m). L'e2-medium nominal donne environ 2 972Mi mais conserve
940m schedulables ; la baisse ARC mesurée est donc nécessaire. La marge CPU
nominale pendant DNS est **19m**, et ARC + DNS simultanés dépasseraient ce CPU.
Ces calculs sont des prévisions ; mesurer Allocatable sur le nœud créé, vérifier
les requests réelles, les redémarrages et la pression avant la baisse workers.
Si le budget ne tient pas, garder l'ancien pool à min=1 ; proposer un système
e2-standard-2 après accord, sans supprimer l'observabilité ni recréer le cluster.
Les règles de réservation sont documentées par [Google](https://docs.cloud.google.com/kubernetes-engine/docs/concepts/plan-node-sizes).

## Plans distants finaux et limites

| Stack | DEV | PROD |
| --- | --- | --- |
| foundation | **0 ajout, 0 changement, 0 suppression** | **5 créations**, 0 changement/suppression : API Compute, VPC, subnet, Router, NAT |
| gke | **1 création system e2-medium, 2 updates cluster/workers, 0 suppression/remplacement** | **Échec attendu : VPC absent** ; aucun plan complet valide |
| runners | **1 adoption de données DNS, 2 updates Helm, 0 suppression/remplacement** ; arc-metrics inchangée | **Échec : aucun contexte/cluster PROD utilisable** ; aucun plan complet valide |

Le diff cluster DEV se limite aux trois addons inutilisés. Logs, métriques,
identité/localisation, réseau, IAM et API restent identiques. Les changements
de labels/taints et NodeLocal DNS peuvent faire tourner les VM ; aucun plan DEV
ne remplace le cluster. Les plans ne possèdent aucun bucket de state ni WIF.
Les premiers plans dangereux sont périmés et ne doivent pas être appliqués.

Un plan PROD GKE/runners ne peut pas être validé sans ses dépendances. Les
recréer imposerait des apply, exclus de cette session. **DEV est préparé pour
la migration progressive ; PROD exige une décision de remise en service et
de nouveaux plans.** La readiness d'un déploiement PROD n'est pas attestée.

## Vérifications

- Terraform 1.16.6 : fmt récursif réussi ; validate bootstrap/foundation/GKE/runners
  réussi ; tests mockés GKE DEV/PROD (1 chacun) et runners DEV/PROD (2 chacun),
  soit **6 tests réussis**, incluant conservation métriques/disques et rollback DNS.
- Inspecteur foundation : **30 tests Python réussis**. Les restrictions locales
  sur les dossiers temporaires ont nécessité une réexécution autorisée.
- Discord-proxy après le lock de main : npm ci, **102 tests réussis**, audit npm
  sans vulnérabilité. Aucun changement de source applicative.
- Actionlint 1.7.12 : tous les workflows passent après adaptation du smoke test.
- Helm 4.3.1 : lint et rendu des trois charts avec les valeurs du plan DEV,
  validation Kubernetes en dry-run client et assertions de placement réussis.
  Les deux tfvars sont couverts par les tests Terraform ; aucun rendu ne prouve
  l'installation réelle en PROD. L'avertissement Helm sur githubConfigSecret
  string est attendu pour la référence au Secret existant.
- Schéma GitHub : tous les workflows passent check-jsonschema 0.40.0.
  Zizmor 1.31.1 hors ligne : aucune finding nouvelle (suppressions existantes
  conservées) ; ce mode ne vérifie pas les actions contre les données en ligne.
- Les 11 blocs PowerShell de la procédure sont analysés sans erreur par le
  parseur PowerShell ; leurs commandes apply restent réservées à l'opérateur.

GitNexus a été réindexé pour ce checkout. Les impacts des guides sont LOW et
leurs liens identifient les guides foundation/runners et README principal.
Terraform/YAML donnent UNKNOWN : leurs dépendances ont été confirmées par
recherche textuelle, tests et plans. La recherche FTS GitNexus est indisponible
sur ce poste ; une absence de résultat n'a jamais été interprétée comme innocuité.
Les analyses detect_changes all et compare sont exécutées avant le commit,
sans accepter un résultat partial/truncated comme contrôle propre : all porte
sur 30 fichiers / 52 symboles, compare origin/main sur 33 fichiers / 61 symboles,
risque LOW, aucun indicateur partial/truncated. Les zéros de processus ne lèvent
pas les limites de résolution Terraform/YAML déjà signalées.

Les plans, kubeconfig, logs bruts, identifiants et aides de validation restent
dans tmp ignoré. Aucun secret, token, state ou plan binaire n'est versionné.
Les scénarios de jobs réels, rollout sur system, OOM et retour automatique à zéro
restent à exécuter après apply. Aucun workflow ni message à un collègue n'a été
envoyé pendant cet audit.
