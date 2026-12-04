# Retour à l'objectif e2-small — validation du 4 décembre 2026

> État actuel DEV et préparation Cloud DNS/0–3 : [rapport](CLOUD-DNS-VALIDATION.md).

Les conclusions antérieures ci-dessous sont historiques ; les étapes déjà appliquées ne sont pas à recommencer.

[Commandes et rollback](MIGRATION.md) · [Coûts détaillés](COSTS-2026-12-04.md) ·
[Référence e2-medium dd4b920](VALIDATION-2026-12-04.md)

## Résultat et modifications implémentées

La cible DEV/PROD redevient **system : exactement 1 e2-small fixe, 30 Go**, avec
**github-runners : e2-standard-2, 30 Go, total 0–2**. Le défaut et les deux tfvars
sont modifiés ; une validation rejette plus d'un nœud système. **La migration
e2-small n'est pas homologuée et le passage des workers à zéro est bloqué**
par une précondition Terraform tant que e2_small_capacity_verified=false.
Le booléen représente une validation réelle ; les tests mockés ne la fournissent
pas. Ne pas le mettre à true pour contourner l'échec du plan actuel.

Optimisations effectivement codées, sans apply :

| Composant | Avant dd4b920 | Après | Économie de requests / effet |
| --- | --- | --- | --- |
| ARC controller | 25m/64Mi, limites 500m/256Mi | Inchangé | 0 ; éviter une réduction sans marge suffisante |
| ARC listener | 25m/64Mi, limites 500m/256Mi | **10m/32Mi**, limites inchangées | **15m et 32Mi** ; pic CPU 3,45m et RAM 19,70Mi sur l'historique disponible |
| arc-metrics, deux PodMonitoring | 30s | **60s**, configurable 30s/60s | ~50 % d'échantillons ARC en moins à cardinalité constante ; aucune RAM/CPU d'agent promise |
| Managed Prometheus | Activé | Conservé | 0 ; aucune métrique retirée |
| kube-state-metrics | POD/DAEMONSET/DEPLOYMENT/STATEFULSET, 30s | Conservé | 0 ; configuration gérée inchangée |
| Agents réseau, logs et métriques GKE | Valeurs gérées | Conservés | 0 ; aucune modification non supportée |
| CSI inutilisés et NodeLocal DNS | Désactivation déjà codée | Conservée après nouvel audit stockage vide | Gain déjà inclus dans dd4b920 : 80m/300Mi, pas une nouvelle économie |
| Workers | minRunners=0/maxRunners=2 ; labels/taints/selectors | Conservés | Économie VM uniquement après retour réel à zéro |

Le passage de collecte à 60s a été **explicitement autorisé par l'utilisateur**.
Les mêmes deux cibles, séries, selectors, ports et chemins sont conservés.
La résolution temporelle baisse ; les cumuls de compteurs restent exposés,
mais un état instantané bref peut ne pas être échantillonné. Le rollback 30s
est testé. Aucun filtre de séries ou périmètre de logs n'est ajouté.

Le listener conserve une request RAM 62 % au-dessus de son pic échantillonné
de 19,70Mi et une request CPU 2,9× son pic de 3,45m. Ce sont des réservations,
pas des plafonds abaissés : ses limites restent 500m/256Mi. Le controller avait
un pic de 9,56m sur plusieurs incarnations et 46,32Mi sur l'incarnation actuelle ;
ses 25m/64Mi sont conservés. Une mesure à 60s ne prouve pas l'absence de pics
plus brefs : deux jobs réels, redémarrages et surveillance OOM restent requis.

## Audit réel et méthode

Collecte en lecture seule sur les mêmes vrais backends, nouveaux snapshots
et sept jours de séries Cloud Monitoring paginées : **210 séries CPU et 420
séries mémoire**. CPU : ALIGN_RATE à 60s ; RAM : ALIGN_MAX à 60s, en additionnant
les catégories évictable/non évictable par conteneur et période. Ne pas
confondre le maximum d'une catégorie avec la mémoire totale du conteneur.
Les nombres de points ci-dessous indiquent la couverture réelle : les pods
d'observabilité récents n'ont pas sept jours complets. Les init containers
sans échantillon sont marqués n/d, et non supposés gratuits.

DEV reste à **21 pods sur un e2-standard-2**, pool github-runners seul,
autoscaling 1–2 ; pas de system. Allocatable observé sur ce grand nœud :
1930m et 6 170 204Ki. Cela ne mesure pas un e2-small. Les SA/IAM/WIF, NAT,
réseau et sécurité sont inchangés. Aucun PV/PVC/VolumeAttachment/NFS n'a été
trouvé, aucun pod applicatif. Les trois releases ARC sont déployées.
PROD reste sans cluster, VPC et Router/NAT ; ses trois states restent vides.
Il n'a pas été recréé et aucun ancien state n'a été restauré.

| Conteneur (namespace/pod/nom) | Request CPU/RAM | Limite CPU/RAM | Pic CPU 60s | Pic RAM 60s, catégories sommées | Points CPU |
| --- | --- | --- | ---: | ---: | ---: |
| arc-systems/arc-gha-rs-controller-9b7bd84b-hkv85/manager | 100m / 128Mi | 500m / 256Mi | 6.27m | 46.32Mi | 1301 |
| arc-systems/masterpoulet-dev-gke-6b587ddc-listener/listener | 100m / 128Mi | 500m / 256Mi | 3.45m | 19.70Mi | 10057 |
| gke-managed-cim/kube-state-metrics-0/kube-state-metrics | 100m / 100Mi | sans / 500Mi | 1.96m | 17.87Mi | 1313 |
| gke-managed-cim/kube-state-metrics-0/ksm-metrics-collector | 5m / 30Mi | 1 / 30Mi | 2.46m | 17.77Mi | 1313 |
| gke-managed-cim/kube-state-metrics-0/token-broker-adc-init | 0 / 0 | sans / sans | n/d | n/d | 0 |
| gmp-system/collector-dcvth/prometheus | 4m / 32M | sans / 3G | 9.89m | 88.30Mi | 1312 |
| gmp-system/collector-dcvth/config-reloader | 1m / 4M | sans / 32M | 2.16m | 9.58Mi | 1312 |
| gmp-system/collector-dcvth/config-init | 1m / 4M | sans / 32M | n/d | n/d | 0 |
| gmp-system/collector-dcvth/token-broker-adc-init | 1m / 4M | sans / 32M | n/d | n/d | 0 |
| gmp-system/gmp-operator-59668476dc-m7lzh/operator | 1m / 16M | sans / 2G | 6.24m | 29.53Mi | 1313 |
| kube-system/anetd-5jtpc/cilium-agent | 195m / 170Mi | sans / sans | 94.01m | 431.09Mi | 10080 |
| kube-system/anetd-5jtpc/cilium-agent-metrics-collector | 5m / 30Mi | 1 / 65Mi | 2.37m | 53.61Mi | 10080 |
| kube-system/anetd-5jtpc/cni-writer | 5m / 30Mi | sans / sans | 2.10m | 36.92Mi | 10080 |
| kube-system/anetd-5jtpc/install-cni-binaries | 100m / 10Mi | sans / sans | n/d | n/d | 0 |
| kube-system/anetd-5jtpc/token-broker-adc-init | 0 / 0 | sans / sans | n/d | n/d | 0 |
| kube-system/antrea-controller-horizontal-autoscaler-6bb9985796-pdgkw/autoscaler | 10m / 0 | sans / sans | 0.86m | 20.47Mi | 10080 |
| kube-system/event-exporter-gke-8455577985-4sh7x/event-exporter | 3m / 100Mi | sans / sans | 3.30m | 54.13Mi | 10080 |
| kube-system/event-exporter-gke-8455577985-4sh7x/prometheus-to-sd-exporter | 0 / 0 | sans / sans | 1.15m | 21.93Mi | 10080 |
| kube-system/event-exporter-gke-8455577985-4sh7x/token-broker-adc-init | 0 / 0 | sans / sans | n/d | n/d | 0 |
| kube-system/filestore-lock-release-controller-8b655fb46-kg8cb/filestore-lock-release-controller | 5m / 10Mi | 1 / 800Mi | 1.37m | 17.80Mi | 10080 |
| kube-system/filestore-lock-release-controller-8b655fb46-kg8cb/filestorecsi-lockrelease-metrics-collector | 5m / 30Mi | 1 / 65Mi | 1.27m | 20.48Mi | 10080 |
| kube-system/filestore-lock-release-controller-8b655fb46-kg8cb/token-broker-adc-init | 0 / 0 | sans / sans | n/d | n/d | 0 |
| kube-system/filestore-node-c59hw/gcp-filestore-driver | 5m / 10Mi | sans / sans | 1.90m | 20.64Mi | 10080 |
| kube-system/filestore-node-c59hw/csi-driver-registrar | 5m / 10Mi | sans / sans | 0.12m | 5.96Mi | 10080 |
| kube-system/filestore-node-c59hw/nfs-services | 10m / 110Mi | sans / sans | 0.01m | 1.85Mi | 10080 |
| kube-system/filestore-node-c59hw/filestorecsi-metrics-collector | 5m / 30Mi | 1 / 65Mi | 0.85m | 19.72Mi | 10080 |
| kube-system/filestore-node-c59hw/token-broker-adc-init | 0 / 0 | sans / sans | n/d | n/d | 0 |
| kube-system/fluentbit-gke-smggj/metadata-server-sidecar | 0 / 0 | sans / sans | 2.81m | 7.68Mi | 1321 |
| kube-system/fluentbit-gke-smggj/fluentbit | 100m / 200Mi | sans / 400Mi | 90.58m | 60.76Mi | 1321 |
| kube-system/fluentbit-gke-smggj/fluentbit-metrics-collector | 5m / 30Mi | 1 / 65Mi | 5.60m | 25.20Mi | 1321 |
| kube-system/fluentbit-gke-smggj/token-broker-adc-init | 0 / 0 | sans / sans | n/d | n/d | 0 |
| kube-system/fluentbit-gke-smggj/load-lua-filters | 0 / 0 | sans / sans | n/d | n/d | 0 |
| kube-system/gke-metadata-server-rbpxv/gke-metadata-server | 100m / 100Mi | sans / 200Mi | 8.40m | 37.75Mi | 10080 |
| kube-system/gke-metadata-server-rbpxv/token-broker-adc-init | 0 / 0 | sans / sans | n/d | n/d | 0 |
| kube-system/gke-metrics-agent-7wwtg/autoscaling-metrics-exporter | 5m / 50Mi | sans / 50Mi | 7.46m | 47.99Mi | 1313 |
| kube-system/gke-metrics-agent-7wwtg/core-metrics-exporter | 6m / 50Mi | sans / 50Mi | 5.22m | 45.77Mi | 1313 |
| kube-system/gke-metrics-agent-7wwtg/prometheus-metrics-collector | 10m / 45Mi | 1 / 80Mi | 3.80m | 38.72Mi | 1313 |
| kube-system/gke-metrics-agent-7wwtg/token-broker-adc-init | 0 / 0 | sans / sans | n/d | n/d | 0 |
| kube-system/konnectivity-agent-69df6565b7-wtkc2/konnectivity-agent | 10m / 30Mi | sans / 125Mi | 12.57m | 22.78Mi | 10080 |
| kube-system/konnectivity-agent-69df6565b7-wtkc2/konnectivity-agent-metrics-collector | 5m / 30Mi | 1 / 30Mi | 1.07m | 21.45Mi | 10080 |
| kube-system/konnectivity-agent-69df6565b7-wtkc2/token-broker-adc-init | 0 / 0 | sans / sans | n/d | n/d | 0 |
| kube-system/konnectivity-agent-autoscaler-6dfcb45f99-85vs2/autoscaler | 10m / 10M | sans / sans | 1.14m | 19.42Mi | 10080 |
| kube-system/kube-dns-8655c95c6f-c7zbb/kubedns | 100m / 70Mi | sans / 210Mi | 3.52m | 28.18Mi | 10080 |
| kube-system/kube-dns-8655c95c6f-c7zbb/kubedns-metrics-collector | 10m / 45Mi | 1 / 45Mi | 1.71m | 22.66Mi | 10080 |
| kube-system/kube-dns-8655c95c6f-c7zbb/token-broker-adc-init | 0 / 0 | sans / sans | n/d | n/d | 0 |
| kube-system/kube-dns-autoscaler-6c8c49dbdc-dv682/autoscaler | 20m / 10Mi | sans / sans | 0.92m | 19.27Mi | 10080 |
| kube-system/metrics-server-v1.36.0-758c886c7c-f65cd/metrics-server | 43m / 55Mi | 43m / 55Mi | 16.01m | 33.02Mi | 10080 |
| kube-system/netd-65bp5/netd | 2m / 30Mi | sans / sans | 7.02m | 56.83Mi | 10080 |
| kube-system/netd-65bp5/netd-metrics-collector | 5m / 30Mi | 1 / 65Mi | 1.10m | 48.21Mi | 10080 |
| kube-system/netd-65bp5/install-cni | 1m / 5Mi | sans / sans | 0.00m | 6.95Mi | 10080 |
| kube-system/netd-65bp5/token-broker-adc-init | 0 / 0 | sans / sans | n/d | n/d | 0 |
| kube-system/node-local-dns-67kpg/node-cache | 25m / 20Mi | sans / sans | 9.46m | 23.30Mi | 10080 |
| kube-system/node-local-dns-67kpg/nodelocaldns-metrics-collector | 5m / 30Mi | 1 / 65Mi | 1.54m | 18.86Mi | 10080 |
| kube-system/node-local-dns-67kpg/token-broker-adc-init | 0 / 0 | sans / sans | n/d | n/d | 0 |
| kube-system/pdcsi-node-lzmqz/gce-pd-driver | 5m / 10Mi | sans / 450Mi | 0.60m | 21.95Mi | 10080 |
| kube-system/pdcsi-node-lzmqz/pdcsi-metrics-collector | 5m / 30Mi | 1 / 30Mi | 0.81m | 16.84Mi | 10080 |
| kube-system/pdcsi-node-lzmqz/csi-driver-registrar | 5m / 10Mi | sans / 50Mi | 0.10m | 3.89Mi | 10080 |

La request effective d'un pod inclut les init sidecars Always, les maxima
de phases init classiques et l'overhead. Il ne faut pas additionner tous les
init containers terminés au régime stable. Les limites absentes ne sont pas
des consommations nulles. Les limites GMP 3G/2G, supérieures au nœud candidat,
ne garantissent aucune protection de celui-ci contre la pression mémoire.

## Budgets et démonstration de la limite e2-small

| Budget d'un unique système, observabilité conservée | Stable CPU / RAM | Plus grand rollout individuel CPU / RAM |
| --- | --- | --- |
| dd4b920, kube-dns | 811m / 1 427,13Mi | 921m / 1 542,13Mi (DNS) |
| Code optimisé, kube-dns | **796m / 1 395,13Mi** | **906m / 1 510,13Mi** (DNS) |
| Alternative Cloud DNS après retrait effectif des deux Deployments DNS | 666m / 1 270,13Mi | 669m / 1 370,13Mi (event-exporter) |
| Cibles souhaitées | <700m / <1 100Mi | <800m / <1 250Mi |

Sur la version GKE 1.36 actuelle, les plafonds nominaux estimés sont :

| Machine | RAM nominale | Allocatable RAM théorique | CPU schedulable estimé | Marge RAM stable / rollout retenu | Marge CPU stable / rollout |
| --- | --- | --- | --- | --- | --- |
| e2-small | 2Gi | 1 436Mi | 940m | **40,87Mi / −74,13Mi** | 144m / 34m |
| e2-medium, secours | 4Gi | 2 972Mi | 940m | 1 576,87Mi / 1 461,87Mi | 144m / 34m |

Les shared-core E2 réservent 1060m pour GKE ; deux vCPU visibles ne sont pas
deux vCPU soutenus. e2-small soutient 0,5 vCPU, e2-medium 1 vCPU. La capacité
mémoire vue par le noyau est plus basse que la RAM nominale : ces chiffres
sont des plafonds, à remplacer par Allocatable mesuré lors d'une sonde.
[Réservations GKE](https://docs.cloud.google.com/kubernetes-engine/docs/concepts/plan-node-sizes).

Le rollout DNS géré exige une copie supplémentaire (115Mi/110m) : maxSurge=10%,
maxUnavailable=0, arrondi à un pod. Celui du controller ARC ajoute 64Mi/25m.
Les pods permanents n'ont pas tous leur consommation plafonnée ; la somme des
requests ne suffit donc pas. Sur l'historique, une enveloppe à 60s normalisée
à une copie de chaque rôle permanent atteint **1 398,91Mi avec kube-dns** et
**1 320,53Mi sans ses deux Deployments**. Cette enveloppe sélectionne le plus
grand conteneur parmi les répliques d'un rôle : elle n'est pas une mesure d'un
e2-small ni un pic instantané prouvé sur un seul nœud. La somme brute de tous
les pods historiques serait trompeuse car deux workers ont parfois coexisté.
La baisse de request du listener ne réduit pas mécaniquement cet usage réel.

Même dans l'alternative Cloud DNS, les seuls agents et l'observabilité gérés,
**sans aucune request ARC**, exigent 1 174,13Mi : la cible stable <1 100Mi
ne peut pas être obtenue sans toucher à ces composants ou à leurs fonctionnalités.
Cette alternative ne laisse que 65,87Mi de marge nominale pendant le rollout
event-exporter, avant les incertitudes du petit nœud et les pics non échantillonnés.
Elle n'est donc pas retenue comme moyen de qualifier e2-small. La configuration
actuelle dépasse déjà son plafond RAM pendant le DNS : **migration bloquée**.

## Options officiellement supportées étudiées

| Option | Conclusion et implémentation |
| --- | --- |
| Cloud DNS cluster scope | Supporté, même visibilité cluster.local, controller côté control plane. Migration des nœuds nécessaire ; kube-dns continue de tourner tant que les deux Deployments ne sont pas ramenés à zéro. Gain net 125Mi/130m seulement après cette étape ; frais DNS supplémentaires. Non activé car insuffisant et payant, voir budget/coûts. |
| Cloud DNS VPC scope | Modifie la visibilité et le domaine, avec contraintes de recréation/retour. Exclu pour préserver réseau et sémantique. |
| NodeLocal DNS | Déjà retiré de la cible car facultatif ici ; aucun nouveau gain compté. Pas nécessaire pour le calcul Cloud DNS cluster scope sans cache. |
| Custom kube-dns/CoreDNS | Officiellement possible via remplacement administré par l'équipe. Ajoute images, sécurité et maintenance ; ressources/haute disponibilité non validées. Pas de remplacement ni patch des agents gérés pour gratter des requests. |
| Réduire les ressources ARC | Listener ajusté d'après mesures ; controller conservé. Pas de réduction des limites ni suppression des métriques. |
| Retirer Managed Prometheus/KSM | Interdit par le périmètre, pas implémenté. KSM nécessite les métriques système et Managed Prometheus. |
| VPA GMP | Officiellement supporté via OperatorConfig, mais nécessite VPA cluster et ajoute des composants. Les requests GMP actuelles sont souvent sous l'usage, donc VPA pourrait les augmenter. Non activé comme fausse économie. |
| Fréquence/filtrage de collecte | Intervalle ARC 60s autorisé et codé. KSM reste à 30s. Aucun doublon trouvé : deux PodMonitoring ARC, un ClusterPodMonitoring KSM ; pas de collector/ServiceMonitor supplémentaire. Aucun gain RAM garanti. |
| Agent de logs | Variante DEFAULT déjà utilisée ; MAX_THROUGHPUT demande beaucoup plus de CPU/RAM. SYSTEM_COMPONENTS et WORKLOADS conservés ; aucune exclusion de logs de supervision. |
| Petites variantes anetd | Les DaemonSets xs/s sont réservés à la famille ek par affinité ; e2-small est E2. Ne pas changer les labels réservés ou patcher le CNI pour les forcer. |
| Métriques système | Les variantes gke-metrics-agent de niveau supérieur augmentent les requests. Le niveau courant est déjà le plus petit observé ; aucune métrique indispensable supprimée. |
| Rollout Recreate / DNS sans surge | Éviterait des copies mais introduirait une indisponibilité pour masquer le manque de capacité. Pas retenu. Rollouts séquentiels, ancien pool conservé et fallback disponibles. |
| Disques / placement | 30 Go pd-standard, COS, workers isolés ; stockage éphémère 2Gi/6Gi conservé pour les builds. Ni PVC ni disque plus petit, Spot ou troisième pool. |

Sources primaires : [Cloud DNS](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/cloud-dns),
[DNS custom](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/custom-kube-dns),
[Managed Prometheus/VPA](https://docs.cloud.google.com/stackdriver/docs/managed-prometheus/setup-managed),
[KSM](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/kube-state-metrics),
[logs GKE](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/adjust-log-throughput),
[ARC](https://docs.github.com/en/actions/how-tos/manage-runners/use-actions-runner-controller/deploy-runner-scale-sets),
[rollouts Kubernetes](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/).

## Plans et tests exécutés

| Plan réel | Résultat |
| --- | --- |
| Foundation DEV | Aucun changement |
| GKE DEV, cible e2-small par défaut | **Échec attendu de la précondition** : pas de plan complet applicable et pas de certification |
| GKE DEV, ciblage addons | 0 création, 1 update cluster, 0 destruction |
| GKE DEV, sonde system ciblée, workers min=1 | 1 création e2-small, 1 update cluster dépendante, 0 destruction ; workers existants non modifiés par le ciblage |
| GKE DEV, fallback e2-medium | 1 création system, 2 updates cluster/workers, 0 destruction/remplacement de cluster |
| Runners DEV, défauts | 1 adoption de données DNS, 3 updates Helm, 0 destruction ; arc-metrics change seulement d'intervalle |
| Foundation PROD | 5 créations ; aucune application |
| GKE/Runners PROD | Bloqués par VPC/cluster absents ; pas de plan complet valide |

La sonde ciblée inclut les addons parce qu'ils n'ont pas été appliqués. La
procédure les traite d'abord ; replanifier chaque étape après le précédent
apply. La rotation de VM induite par NodeLocal DNS n'est pas un remplacement
du cluster. Aucune ressource bootstrap, WIF, bucket ou réseau n'est supprimée.
Tous les backends sont GCS, couples bucket/préfixe DEV/PROD vérifiés et workspace
default ; aucun -lock=false ou plan fictif pour PROD.

Terraform fmt et validate des quatre racines concernées réussis ; **16 tests
Terraform mockés** (5 GKE et 3 runners, chacun en DEV/PROD), couvrant le refus
du scale-to-zero non qualifié, sonde avec ancien pool, secours medium, nœud
système unique, placement, limites, observabilité et retour de collecte à 30s.
Les trois charts passent lint/template, assertions de placement et validation
Kubernetes dry-run client. Actionlint et **30 tests Python foundation** passent.
Les workflows et le code applicatif restent inchangés. Aucun job, redémarrage,
apply, destroy ou changement manuel GCP n'a été lancé.

La fiche précédente reste la référence historique dd4b920 ; les profils et
commandes actuels sont dans MIGRATION.md. Les données détaillées et plans bruts
restent hors Git dans tmp. Les analyses GitNexus all/compare sont réalisées
avant commit ; la résolution HCL UNKNOWN a été complétée par recherches,
schémas de providers, tests et plans, sans considérer les zéros comme innocuité.

## Vérification opérateur et risques restants

Avant toute baisse workers : Allocatable et budget des pods à déplacer, DNS,
deux jobs, ARC controller/listener après redémarrage, rollouts séparés, absence
de Pending/OOM/éviction/MemoryPressure/DiskPressure, métriques conservées,
lecture du throttling CPU sous charge, retour workers à zéro puis redémarrage
depuis zéro. Les métriques CPU à 60s ne prouvent pas l'absence de throttling
intraminute. Les logs autoscaler historiques incriminent listener ARC et
kube-dns ; ne pas généraliser safe-to-evict=true aux agents.

**Avec le budget actuel, ne pas effectuer cette baisse sur e2-small.** Garder
l'ancien pool permanent et utiliser le secours e2-medium après revue du plan.
Même medium ne dispose que de 34m de marge schedulable pendant le plus grand
rollout : pas de rollouts simultanés et revalidation après chaque évolution GKE.
Le nœud système unique reste un point de défaillance ; son upgrade interrompt
ARC brièvement. PROD demeure bloqué indépendamment de ce dimensionnement.
