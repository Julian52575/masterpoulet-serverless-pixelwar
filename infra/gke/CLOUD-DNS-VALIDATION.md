# DEV â€” Ã‰tat vÃ©rifiÃ© le 4 dÃ©cembre 2026

## Deployment update - 2026-12-05

DEV and PROD GKE infrastructure is deployed.
Each cluster has one e2-small system node and 1-3 e2-standard-2 workers.
ARC is configured for 0-3 ephemeral runners.
Two parallel ARC jobs passed on DEV and PROD.
Worker scale-to-zero remains disabled.
DEV legacy DNS is retired. Fresh PROD uses Cloud DNS.
Earlier dated reports are historical.

DEV: https://github.com/Julian52575/masterpoulet-serverless-pixelwar/actions/runs/47436481716
PROD: https://github.com/Julian52575/masterpoulet-serverless-pixelwar/actions/runs/47444283126

[Commandes Terraform](MIGRATION.md) Â· [Architecture](README.md) Â· [ARC](../runners/README.md)

## AppliquÃ© sur DEV

- Control plane dÃ©jÃ  terminÃ©, puis les deux pools mis Ã  niveau par Terraform
  vers 1.36.5-gke.2370002 ; aucun remplacement de cluster ou troisiÃ¨me pool.
- System : un e2-small. Workers : e2-standard-2, minimum 1 et maximum 3.
  Disques 30 Go pd-standard ; CSI inutilisÃ©s et NodeLocal dÃ©sactivÃ©s conservÃ©s.
- Cloud DNS CLUSTER_SCOPE utilisÃ© par les nouveaux pods des deux pools :
  nameserver 169.254.169.254, rÃ©solution kubernetes.default.svc.cluster.local,
  github.com, ghcr.io et HTTPS GitHub/GHCR rÃ©ussis avant ET aprÃ¨s le retrait.
- Kube-dns et son autoscaler : replicas=0. Templates strictement inchangÃ©s.
  Les pods de validation temporaires ont Ã©tÃ© supprimÃ©s.
- ARC minRunners=0/maxRunners=3 appliquÃ© ; controller 25m/64Mi et listener
  10m/32Mi prÃªts sur Small, aucun runner au repos. Deux PodMonitoring Ã  60s.
- Event Exporter dÃ©placÃ© sur Small et disponible. Son rollout reste bloquÃ© :
  l'ancienne rÃ©plique fonctionne, la nouvelle ne trouve pas assez de mÃ©moire.
- Managed Prometheus, kube-state-metrics et logs conservÃ©s. Aucun changement
  applicatif, pipeline, IAM/WIF, secret, bucket, rÃ©seau ou base de donnÃ©es.

## CapacitÃ© rÃ©elle et dÃ©cision

Calcul des requests incluant les sidecars initContainers/restartPolicy=Always
et le pic des init containers ; les pods de test et pods terminÃ©s sont exclus.

| Mesure Small | CPU | RAM |
| --- | --- | --- |
| Allocatable | 940m | 1 358,35 MiB |
| Requests permanentes actuelles | 681m | 1 330,13 MiB |
| Marge de requests au repos | 259m | **28,22 MiB** |
| Marge pendant surge Event Exporter (+3m/100Mi) | 256m | **âˆ’71,78 MiB** |
| Marge pendant surge controller (+25m/64Mi) | 234m | **âˆ’35,78 MiB** |

Deux agents Konnectivity sont actuellement prÃ©sents sur Small (60 MiB chacun).
L'ancienne projection Ã  un agent donnait dÃ©jÃ  âˆ’11,78 MiB pour le rollout de
l'Event Exporter ; la mesure actuelle est plus contraignante. Les requests
ne plafonnent pas la consommation rÃ©elle. Le redÃ©marrage initial du controller
pendant l'upgrade n'est pas une preuve de stabilitÃ© sous charge.

**Small non qualifiÃ©, zÃ©ro worker non activÃ©.** La protection reste false et
DEV conserve min=1 dans son tfvars, sans override obligatoire. MÃªme si la
consommation instantanÃ©e est infÃ©rieure aux requests, le scheduler refuse la
rÃ©plique supplÃ©mentaire. Les tests GitHub antÃ©rieurs et le scale-down 2â†’1
restent acquis ; aucun nouveau test exhaustif ni trois jobs simultanÃ©s.

## Optimisations supportÃ©es et coÃ»t

Le retrait des pods DNS libÃ©re **130m CPU / 125 MiB** de requests. Aucun
agent managÃ© n'est redimensionnÃ© pour faire passer artificiellement le budget.
La collecte ARC Ã  60s conserve toutes les mÃ©triques et deux cibles avec moitiÃ©
moins de scrapes. Le maximum 3 ne rÃ©serve pas trois workers au repos ; le
minimum de protection 1 continue en revanche Ã  coÃ»ter un worker permanent.

Cloud DNS est un service facturÃ© : estimation prÃ©cÃ©dente 0,60 USD/mois pour
les trois zones DEV, puis requÃ©tes selon usage (premier palier 0,40 USD/million).
Les zones sont crÃ©Ã©es par GKE, sans doublon Terraform.
[Prix DNS](https://cloud.google.com/dns/pricing) Â· [ModÃ¨le de coÃ»ts](COSTS-2026-12-04.md).

Aucune rÃ©duction supplÃ©mentaire supportÃ©e ne rÃ©sout ici le budget tout en
conservant les fonctionnalitÃ©s : logging DEFAULT est dÃ©jÃ  le profil lÃ©ger,
rÃ©servations GKE non rÃ©ductibles sous leur dÃ©faut, VPA GMP susceptible d'ajouter
des composants et d'augmenter des requests. Les nouvelles rÃ©servations Ã  partir
de 1.36.6 ne justifient pas de changer le control plane ni de promettre une marge.
[RÃ©servations GKE](https://docs.cloud.google.com/kubernetes-engine/docs/concepts/plan-node-sizes) Ã©
[Configuration systÃ¨me](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/node-system-config).
Le profil Medium temporaire reste conservÃ©, non sÃ©lectionnÃ©, jusqu'Ã© qualification.

## Terraform et PROD

Provider kubectl 0.1.14 verrouillÃ© pour ne gÃ©rer que replicas et la clÃ© linear.
Il prÃ©serve les objets GKE Ã  la destruction (delete.skip=true). La transition
removed/destroy=false conserve la clÃ© ConfigMap dÃ©jÃ  protÃ©gÃ©e, sans effacement
ou import manuel. Les deux Deployments conservent leurs ressources managÃ©es.

Plans DEV relus puis appliquÃ©s : deux mises Ã  jour de pools, ARC max=3, adoption
limitÃ©e des champs DNS ; aucune suppression distante. Les commandes finales
sont natives : init, plan, apply et destroy, sans wrapper ni script ajoutÃ©.
Tests ciblÃ©s runners modifiÃ©s : **5 rÃ©ussis**, providers mockÃ©s ; pas de reprise
des anciennes suites. La qualification DNS repose sur les tests rÃ©els ci-dessus.
Plans finaux complets GKE et runners DEV : **aucun changement**, aprÃ¨s les apply.

PROD reste absent et intact : aucun apply. Le module commun prÃ©pare deux pools,
Small fixe, workers cible 0â€“3, ARC 0â€“3, Cloud DNS et disques 30 Go. Le plan rÃ©el
Ã©choue sur masterpoulet-prod-vpc absent ; le prÃ©requis foundation et le Secret
ARC restent nÃ©cessaires. La prÃ©condition de capacitÃ© demeure active et les
confirmations DNS PROD attendent sa future validation. Aucun dÃ©ploiement
PROD complet ou scale-to-zero rÃ©el n'est revendiquÃ©.
